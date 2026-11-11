import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, guardianConsents, isNull, sql, users, type Db } from "@studia/db";
import type { GuardianConsentStatus, GuardianRevocationStatus } from "@studia/schemas";
import { ageBandFor, currentAgeBand, type AgeBand, type BirthMonth } from "./age.ts";
import type { Mailer } from "./mailer.ts";
import { hitRateLimit, type RateLimitRule } from "./rate-limit.ts";

/** Durée de validité d'une demande envoyée au tuteur (bornée aussi par la policy d'insertion). */
export const CONSENT_REQUEST_TTL_DAYS = 7;
/** Demandes par élève sur 24 h. */
export const MAX_CONSENT_REQUESTS_PER_DAY = 3;
/** Demandes reçues par une même adresse sur 24 h, tous élèves confondus (anti-harcèlement). */
export const MAX_REQUESTS_PER_GUARDIAN_PER_DAY = 3;

/** Refus métier, traduit en code HTTP stable par les routes. */
export class ConsentError extends Error {
  constructor(
    readonly code:
      | "age_already_declared"
      | "invalid_birth_date"
      | "consent_not_required"
      | "consent_already_granted"
      | "guardian_is_student"
      | "too_many_requests"
      | "invalid_token",
  ) {
    super(code);
    this.name = "ConsentError";
  }
}

export interface ConsentServiceDeps {
  /** Connexion studia_auth : seule habilitée à écrire l'âge et les consentements (ADR-0005). */
  authDb: Db;
  mailer: Mailer;
  webOrigin: string;
  now?: () => Date;
}

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** « alice@exemple.fr » → « a***@exemple.fr ». */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

/**
 * Forme canonique d'une boîte mail pour comparer élève et tuteur : casse, sous-adresse `+tag`,
 * et points ignorés par Gmail. Ne sert qu'à la comparaison, jamais au stockage ni à l'envoi.
 */
export function canonicalMailbox(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf("@");
  if (at < 1) return lower;
  let local = lower.slice(0, at).split("+")[0] ?? "";
  let domain = lower.slice(at + 1);
  if (domain === "googlemail.com") domain = "gmail.com";
  if (domain === "gmail.com") local = local.replaceAll(".", "");
  return `${local}@${domain}`;
}

export function createConsentService({
  authDb,
  mailer,
  webOrigin,
  now = () => new Date(),
}: ConsentServiceDeps) {
  async function findByToken(token: string) {
    const [row] = await authDb
      .select({
        id: guardianConsents.id,
        userId: guardianConsents.userId,
        guardianEmail: guardianConsents.guardianEmail,
        tokenHash: guardianConsents.tokenHash,
        expiresAt: guardianConsents.expiresAt,
        grantedAt: guardianConsents.grantedAt,
        revokedAt: guardianConsents.revokedAt,
        studentEmail: users.email,
      })
      .from(guardianConsents)
      // Jointure soumise à la RLS de studia_auth : un compte supprimé n'apparaît pas.
      .innerJoin(users, eq(users.id, guardianConsents.userId))
      .where(eq(guardianConsents.tokenHash, sha256(token)));
    if (!row || row.revokedAt || !row.expiresAt || row.expiresAt <= now()) {
      throw new ConsentError("invalid_token");
    }
    return row;
  }

  /** Consentement donné désigné par un jeton de retrait (sans expiration), retiré ou non. */
  async function findByRevokeToken(revokeToken: string) {
    const [row] = await authDb
      .select({
        id: guardianConsents.id,
        revokedAt: guardianConsents.revokedAt,
        studentEmail: users.email,
      })
      .from(guardianConsents)
      .innerJoin(users, eq(users.id, guardianConsents.userId))
      .where(eq(guardianConsents.revokeTokenHash, sha256(revokeToken)));
    if (!row) throw new ConsentError("invalid_token");
    return row;
  }

  return {
    /** Limitation de débit des routes du module (par IP), partagée entre instances. */
    allow(key: string, rule: RateLimitRule): Promise<boolean> {
      return hitRateLimit(authDb, key, rule, now().getTime());
    },

    /** Déclaration d'âge, une seule fois (la base le garantit aussi : trigger users_age_guard). */
    async declareAge(userId: string, birth: BirthMonth): Promise<AgeBand> {
      let band: AgeBand;
      try {
        band = ageBandFor(birth, now());
      } catch {
        throw new ConsentError("invalid_birth_date");
      }
      const updated = await authDb
        .update(users)
        .set({ birthYear: birth.year, birthMonth: birth.month, ageBand: band })
        .where(and(eq(users.id, userId), isNull(users.ageBand)))
        .returning({ id: users.id });
      if (updated.length === 0) throw new ConsentError("age_already_declared");
      return band;
    },

    /**
     * Envoie (ou renvoie) la demande de consentement au tuteur d'un moins de 15 ans. Contrôles et
     * écriture dans une même transaction, sérialisée par élève : deux requêtes simultanées ne
     * peuvent ni dépasser le quota ni laisser deux jetons valides (index unique partiel en plus).
     * L'email part avant le commit : s'il échoue, rien n'est consommé ni invalidé.
     */
    async requestGuardianConsent(userId: string, guardianEmail: string): Promise<void> {
      const since = new Date(now().getTime() - 24 * 60 * 60 * 1000);
      const token = randomBytes(32).toString("base64url");

      await authDb.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`consent:${userId}`}))`);

        const [student] = await tx
          .select({
            email: users.email,
            ageBand: users.ageBand,
            birthYear: users.birthYear,
            birthMonth: users.birthMonth,
          })
          .from(users)
          .where(eq(users.id, userId));
        // Âge du jour, pas la tranche déclarée : à 15 ans, plus de consentement (STU-062).
        if (!student || currentAgeBand(student, now()) !== "u15") {
          throw new ConsentError("consent_not_required");
        }
        if (canonicalMailbox(student.email) === canonicalMailbox(guardianEmail)) {
          throw new ConsentError("guardian_is_student");
        }

        const existing = await tx
          .select({ grantedAt: guardianConsents.grantedAt, revokedAt: guardianConsents.revokedAt })
          .from(guardianConsents)
          .where(eq(guardianConsents.userId, userId));
        if (existing.some((c) => c.grantedAt && !c.revokedAt)) {
          throw new ConsentError("consent_already_granted");
        }

        const [byStudent] = await tx
          .select({ n: count() })
          .from(guardianConsents)
          .where(and(eq(guardianConsents.userId, userId), gt(guardianConsents.requestedAt, since)));
        const [byGuardian] = await tx
          .select({ n: count() })
          .from(guardianConsents)
          .where(
            and(
              sql`lower(${guardianConsents.guardianEmail}) = lower(${guardianEmail})`,
              gt(guardianConsents.requestedAt, since),
            ),
          );
        if (
          (byStudent?.n ?? 0) >= MAX_CONSENT_REQUESTS_PER_DAY ||
          (byGuardian?.n ?? 0) >= MAX_REQUESTS_PER_GUARDIAN_PER_DAY
        ) {
          throw new ConsentError("too_many_requests");
        }

        // Une seule demande en attente à la fois (index unique partiel) : les précédentes, même
        // déjà expirées, perdent leur jeton ; leur échéance n'est jamais repoussée.
        await tx
          .update(guardianConsents)
          .set({ expiresAt: sql`least(${guardianConsents.expiresAt}, now())`, tokenHash: null })
          .where(
            and(
              eq(guardianConsents.userId, userId),
              isNull(guardianConsents.grantedAt),
              isNull(guardianConsents.revokedAt),
              sql`${guardianConsents.tokenHash} is not null`,
            ),
          );
        // Horodatages fixés par la base (policy : requested_at = now(), validité ≤ 7 jours).
        const [created] = await tx
          .insert(guardianConsents)
          .values({
            userId,
            guardianEmail,
            tokenHash: sha256(token),
            expiresAt: sql`now() + make_interval(days => ${CONSENT_REQUEST_TTL_DAYS})`,
          })
          .returning({ expiresAt: guardianConsents.expiresAt });

        await mailer.sendGuardianConsentRequest({
          to: guardianEmail,
          url: `${webOrigin}/consentement-parental#token=${token}`,
          studentEmail: student.email,
          expiresAt: created?.expiresAt ?? new Date(),
        });
      });
    },

    /** Ce que voit le tuteur avant de confirmer. */
    async lookup(token: string): Promise<GuardianConsentStatus> {
      const row = await findByToken(token);
      return {
        status: row.grantedAt ? "granted" : "pending",
        studentEmail: maskEmail(row.studentEmail),
      };
    },

    /**
     * Confirmation par le tuteur (deuxième étape du double opt-in : une action explicite,
     * pas une simple ouverture du lien, que les antivirus de messagerie déclenchent seuls).
     */
    async confirm(token: string): Promise<GuardianConsentStatus> {
      const row = await findByToken(token);
      const result: GuardianConsentStatus = {
        status: "granted",
        studentEmail: maskEmail(row.studentEmail),
      };
      if (row.grantedAt) return result; // double clic : déjà donné, preuve inchangée

      const grantedAt = now();
      const evidenceHash = sha256(
        JSON.stringify({
          consentId: row.id,
          userId: row.userId,
          guardianEmail: row.guardianEmail,
          tokenHash: row.tokenHash,
          grantedAt: grantedAt.toISOString(),
        }),
      );
      // Jeton de retrait (STU-062) : posé avec la preuve, envoyé au tuteur dans la confirmation.
      // L'email part avant le commit : s'il échoue, rien n'est confirmé et le tuteur réessaie.
      const revokeToken = randomBytes(32).toString("base64url");
      const confirmed = await authDb.transaction(async (tx) => {
        // Mêmes conditions que la lecture : une demande remplacée ou expirée entre-temps
        // n'est pas confirmée (et le trigger guardian_consents_guard le refuserait aussi).
        const updated = await tx
          .update(guardianConsents)
          .set({ grantedAt, evidenceHash, revokeTokenHash: sha256(revokeToken) })
          .where(
            and(
              eq(guardianConsents.id, row.id),
              eq(guardianConsents.tokenHash, sha256(token)),
              isNull(guardianConsents.grantedAt),
              isNull(guardianConsents.revokedAt),
              gt(guardianConsents.expiresAt, sql`now()`),
            ),
          )
          .returning({ id: guardianConsents.id });
        if (updated.length === 0) return false;
        await mailer.sendGuardianConsentGranted({
          to: row.guardianEmail,
          revokeUrl: `${webOrigin}/retrait-consentement#token=${revokeToken}`,
          studentEmail: row.studentEmail,
        });
        return true;
      });
      if (confirmed) return result;
      // Course avec une autre confirmation : seul l'état final compte.
      const again = await findByToken(token);
      if (again.grantedAt) return result;
      throw new ConsentError("invalid_token");
    },

    /** Ce que voit le tuteur avant de retirer son accord (lien de l'email de confirmation). */
    async revocationLookup(revokeToken: string): Promise<GuardianRevocationStatus> {
      const row = await findByRevokeToken(revokeToken);
      return {
        status: row.revokedAt ? "revoked" : "active",
        studentEmail: maskEmail(row.studentEmail),
      };
    },

    /**
     * Retrait par le tuteur, aussi simple que l'octroi (RGPD art. 7.3) : effet immédiat, l'élève
     * repasse en mode restreint. Définitif pour ce consentement (trigger) ; un nouvel accord
     * passe par une nouvelle demande. Horodaté par la base. Un second clic ne change rien.
     */
    async revoke(revokeToken: string): Promise<GuardianRevocationStatus> {
      const row = await findByRevokeToken(revokeToken);
      const result: GuardianRevocationStatus = {
        status: "revoked",
        studentEmail: maskEmail(row.studentEmail),
      };
      if (row.revokedAt) return result;
      const updated = await authDb
        .update(guardianConsents)
        .set({ revokedAt: sql`now()` })
        .where(
          and(
            eq(guardianConsents.id, row.id),
            eq(guardianConsents.revokeTokenHash, sha256(revokeToken)),
            isNull(guardianConsents.revokedAt),
          ),
        )
        .returning({ id: guardianConsents.id });
      if (updated.length > 0) return result;
      // Course avec un autre retrait : seul l'état final compte.
      const again = await findByRevokeToken(revokeToken);
      if (again.revokedAt) return result;
      throw new ConsentError("invalid_token");
    },
  };
}

export type ConsentService = ReturnType<typeof createConsentService>;
