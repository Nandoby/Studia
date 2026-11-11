# ADR-0005 — Déclaration d'âge et consentement parental (< 15 ans)

- **Statut** : Accepté
- **Date** : 2026-11-08
- **Ticket** : STU-012
- **Complète** : ADR-0004 (rôle `studia_auth`, module identity)

## Contexte

En France, un mineur de moins de 15 ans ne peut consentir seul au traitement de ses données pour
un service en ligne (RGPD art. 8, loi Informatique et Libertés art. 45) : il faut aussi le
consentement du titulaire de l'autorité parentale. Un compte créé par l'authentification n'a pas
d'âge (ADR-0004). Le front n'existe pas encore (STU-013, STU-014) : ce ticket couvre l'API et la base.

## Décision

### Âge

- Collecte du **mois et de l'année** de naissance, pas du jour (minimisation).
- Âge calculé **au plus jeune possible** : l'anniversaire ne compte qu'à partir du mois suivant.
  Tranches `u15`, `15_17`, `adult`. Calcul en UTC, identique en TypeScript (`age.ts`) et en SQL
  (`studia_age_band`), testé sur la même table de cas.
- Déclaration **unique** : `POST /v1/me/age`. Le trigger `users_age_guard` refuse, même au rôle
  `studia_auth`, une seconde déclaration, une naissance future ou une tranche incohérente avec la
  date. Une correction passe par le support (rôle propriétaire).

### Consentement parental (double opt-in par email)

1. L'élève de moins de 15 ans donne l'email de son tuteur : `POST /v1/me/guardian-consent`.
   Refus si c'est sa propre boîte (comparaison normalisée : casse, `+tag`, points Gmail ; la policy
   d'insertion, en échec fermé, refuse aussi l'email exact), si un consentement actif existe déjà,
   au-delà de 3 demandes par élève **et** 3 demandes par adresse de tuteur sur 24 h, ou au-delà de
   10 demandes par heure et par IP. Contrôles et écriture se font dans une transaction sérialisée
   par élève ; un index unique partiel garantit une seule demande en attente. Une nouvelle demande
   invalide la précédente ; l'email part avant le commit (un échec d'envoi ne consomme rien).
2. Le tuteur reçoit un lien `WEB_ORIGIN/consentement-parental#token=…`. Le jeton (256 bits) est
   dans le **fragment** : il n'est envoyé à aucun serveur et n'apparaît dans aucun journal. Seule son
   empreinte SHA-256 est stockée ; validité 7 jours.
3. La page du front appelle `POST /v1/guardian-consents/lookup` (email de l'élève masqué), puis,
   sur action explicite du tuteur, `POST /v1/guardian-consents/confirm`. Ouvrir le lien ne suffit
   pas : les antivirus de messagerie suivent les liens d'eux-mêmes. Ces routes publiques sont
   limitées à 30 appels par 10 minutes et par IP (le pool `studia_auth` est partagé avec la
   connexion) et renvoient un 404 identique pour tout jeton invalide.
4. Preuve conservée dans `guardian_consents` : date de demande, date de confirmation et empreinte
   (`evidence_hash`) de l'identifiant, de l'élève, de l'email du tuteur, du jeton et de l'horodatage.
   Le trigger `guardian_consents_guard` interdit de réécrire une preuve, de confirmer une demande
   expirée ou remplacée, de prolonger une demande, de changer son jeton ou de modifier un
   consentement retiré. La policy impose `requested_at = now()` et une validité ≤ 7 jours.

**Limite assumée** : l'email ne prouve pas que son titulaire est le parent. C'est le niveau
habituel pour un service grand public ; un contrôle plus fort (paiement, pièce d'identité) serait
disproportionné ici. À revoir avec l'avis juridique (STU-006).

### Retrait par le tuteur et passage à 15 ans (STU-062, 2026-11-11)

- À la confirmation, un **jeton de retrait** (256 bits, empreinte SHA-256 dans
  `revoke_token_hash`) est posé avec la preuve, dans la même transaction que l'envoi au tuteur
  d'un email de confirmation contenant le lien permanent `WEB_ORIGIN/retrait-consentement#token=…`
  (échec d'envoi : rien n'est confirmé). Le lien n'expire pas : le retrait doit rester aussi
  simple que l'octroi (RGPD art. 7.3).
- Routes publiques `POST /v1/guardian-consents/revocation/lookup` puis `/revocation/confirm`
  (même limite par IP, même 404 pour tout jeton invalide) ; la page affiche l'état, et ne retire
  qu'au clic. Un second retrait renvoie le même état. Effet immédiat : l'élève repasse en mode
  restreint ; un nouvel accord passe par une nouvelle demande.
- Trigger `guardian_consents_guard` : jeton de retrait exigé pour confirmer, interdit sur une
  demande en attente, gelé ensuite ; seul `revoked_at` peut encore changer, une fois, horodaté
  par la base (`now()` imposé) ; un retrait est définitif. L'élève (`studia_app`) n'a aucun droit
  d'écriture sur `guardian_consents`.
- **Passage à 15 ans** : l'accès suit l'**âge du jour** calculé depuis la date de naissance
  (`studia_age_band(…, now())` dans `studia_current_user_has_full_access`, `currentAgeBand` côté
  API), plus la tranche figée à la déclaration. À 15 ans, le consentement n'est plus requis, sans
  tâche planifiée ni réécriture de la déclaration ; `age_band` reste la tranche déclarée (sans
  date de naissance, elle fait foi).
- **Ordre envoi / enregistrement** : l'email de confirmation (avec le lien de retrait) part
  dans la transaction, avant le commit. Un accord n'existe donc jamais sans moyen de retrait.
  Contrepartie assumée : si le commit échoue après l'envoi, le tuteur reçoit un email pour un
  accord non enregistré (lien de retrait sans effet) ; il recommence depuis le lien de demande.
  L'envoi devra avoir un délai court pour ne pas tenir la transaction (fournisseur, STU-058).
- Un jeton de retrait inconnu renvoie 404 ; un jeton valide déjà utilisé renvoie l'état
  « retiré », utile au tuteur. Sans incidence : 256 bits et limite par IP.
- Accords donnés avant la migration 0010 : sans jeton de retrait, et le trigger interdit d'en
  poser un après coup. Aucun en production (phase 0) ; le cas échéant, retrait par le support
  (rôle propriétaire).
- Données déjà déposées après un retrait : conservées mais inaccessibles (mode restreint) en
  attendant l'avis juridique (STU-006) et les durées de conservation (STU-063).

### Niveaux d'accès

`GET /v1/me` renvoie `access` :

- `onboarding` : âge non déclaré ;
- `restricted` : moins de 15 ans sans consentement actif. Pas de dépôt de document ni d'historique ;
  seules les données du compte sont conservées ;
- `full` : 15 ans et plus, ou consentement actif.

Double garde :

- **API** : middleware `requireFullAccess` (403 `onboarding_required` / `guardian_consent_required`),
  à placer sur toute route d'étude (dépôt, historique, générations).
- **Base** : la policy `documents_owner_insert` appelle `studia_current_user_has_full_access()`
  (`SECURITY DEFINER`, sans paramètre : on ne peut interroger que son propre statut). L'API calcule
  `access` avec cette même fonction : les deux ne peuvent pas diverger.

Les générations étant créées par le serveur (rôle propriétaire), leur garde sera le middleware.

## Conséquences

- `studia_auth` reçoit `UPDATE (birth_year, birth_month, age_band)` sur `users` et les droits sur
  `guardian_consents` (migrations 0006 à 0009).
- Le front devra implémenter l'écran de déclaration, l'écran « en attente du tuteur » et la page
  `/consentement-parental` (lecture du fragment, bouton de confirmation).
- En production, l'envoi au tuteur dépend du fournisseur d'email UE (STU-058).
- Les triggers supposent que le module identity se connecte directement en `studia_auth`
  (`current_user`) ; ne pas faire ces écritures depuis une fonction `SECURITY DEFINER`.
- **Avant la mise en production** (STU-063) : durées de conservation (demandes non confirmées, comptes restreints) et mentions d'information
  dans l'email au tuteur (responsable de traitement, finalité, droit de retrait).
