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
- **Avant la mise en production** (STU-062, STU-063) : retrait du consentement par le tuteur
  aussi simple que son octroi (RGPD art. 7.3), recalcul de la tranche au passage à 15 ans,
  durées de conservation (demandes non confirmées, comptes restreints) et mentions d'information
  dans l'email au tuteur (responsable de traitement, finalité, droit de retrait).
