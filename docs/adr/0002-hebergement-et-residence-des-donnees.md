# ADR-0002 — Hébergement UE et résidence des données (Claude, fichiers, emails)

- **Statut** : Accepté (prix et contrats à confirmer avant la mise en production)
- **Date** : 2026-11-12
- **Ticket** : STU-007 (mesures : STU-083)
- **Complète** : ADR-0001 (stack), ADR-0003 (build de production)

## Contexte

CLAUDE.md impose « hébergement et sous-traitants UE » : le public est en partie mineur, les cours
et exercices déposés sont des données personnelles, et ils passent par un modèle de langage.
Il fallait choisir l'hébergeur de la stack (Nuxt, API et workers Node, worker Python, PostgreSQL
16 + pgvector, Redis/Valkey, stockage S3, ClamAV) et la façon d'appeler Claude.

Le comparatif détaillé (sources datées du 2026-11-11) a porté sur Scaleway, OVHcloud et Clever
Cloud, et sur trois voies d'accès à Claude : l'API Anthropic directe, Amazon Bedrock et Google
Vertex AI. Le banc d'essai STU-083 (`packages/prompts/evals`) a comparé Claude à un modèle ouvert
auto-hébergeable sur 14 cas réels : Claude Sonnet 5.5 et Haiku 5.5 les réussissent tous, Qwen 3.5
9B en local en réussit 12 et laisse filer la réponse en mode examen.

## Décision

### Ce que « UE » veut dire ici

**Les données sont traitées et stockées dans l'Union européenne** (décision de l'utilisateur, le
2026-11-12). Un sous-traitant dont la maison mère n'est pas européenne est accepté s'il traite
les données dans des régions de l'UE, avec un DPA et des clauses contractuelles types. Ce choix
est à écrire tel quel dans la politique de confidentialité et le registre des traitements
(STU-038). La lecture plus stricte (juridiction européenne, hors CLOUD Act) n'est pas retenue :
elle ne laisse aujourd'hui aucune voie vers Claude.

### Hébergement : Scaleway, région Paris (fr-par)

- Applications (site, API, workers) en **Serverless Containers** ; **Managed PostgreSQL** avec
  pgvector ; **Managed Redis** pour BullMQ ; **Object Storage** fr-par pour les fichiers.
- Un seul fournisseur, de droit français, données à Paris ; ISO 27001, HDS en France si besoin un
  jour ; exploitation raisonnable pour une équipe réduite.
- Ordre de grandeur pour une petite production sans haute disponibilité : 100 à 110 € HT par
  mois. **Prix tirés d'extraits de recherche, à vérifier dans le simulateur** avant engagement.
- Écart assumé avec CLAUDE.md : Scaleway propose Redis, pas Valkey. BullMQ fonctionne avec l'un
  comme l'autre ; le développement local garde Valkey.
- Alternative si l'exploitation devient un frein : Clever Cloud (PaaS par git push, pgvector,
  HDS), prix à confirmer.

### Claude en production : Amazon Bedrock, profils géographiques UE

- Appels depuis la région **eu-west-3 (Paris)** avec les **profils d'inférence UE** des modèles
  Haiku, Sonnet et Opus 5.5 : l'inférence reste dans des régions de l'UE (Paris, Francfort,
  Stockholm, Milan, Espagne, Irlande d'après la documentation AWS au 2026-11-11). Prompt caching
  disponible.
- Client : le client Bedrock du SDK officiel (`@anthropic-ai/bedrock-sdk`), derrière l'interface de
  `packages/prompts`. Les identifiants de modèle Bedrock restent dans `packages/prompts`, comme
  les autres. **Point d'entrée à confirmer sur un compte AWS** (STU-084) : la fiche AWS de Sonnet
  5.5 ne propose les profils UE (`eu.anthropic.…`) que sur `bedrock-runtime`, pas sur
  `bedrock-mantle` (lecture du 2026-11-11) ; le client Mantle n'est donc pas acquis.
- Garde-fous : politique IAM qui interdit les profils mondiaux (`global.*`) et les régions sources
  hors UE (Londres, Zurich) ; journalisation des invocations désactivée ; confirmation écrite
  d'AWS sur la conservation liée à la détection d'abus.
- Contreparties connues de Bedrock : pas d'API Batch, pas de comptage de jetons sur le point
  d'entrée classique, pas de choix d'outil forcé sur Sonnet et Opus 5.5 (on utilise les sorties
  structurées, validées par Zod).

### Claude en développement : API Anthropic directe

- L'API directe ne propose pas encore de traitement dans l'UE (seulement « us » ou « global »).
  Elle sert **uniquement au développement et aux tests**, avec des données fictives ou les
  documents du développeur, **jamais des données d'élèves**.
- La clé (`ANTHROPIC_API_KEY`) reste dans le `.env` local. La configuration de l'API refusera en
  production une clé d'API directe (STU-021).

### Autres sous-traitants

- **Emails transactionnels** (STU-058) : Scaleway TEM en premier choix (même fournisseur, en
  France) ; Brevo en alternative (stockage partiel chez Google Cloud en Belgique).
- **Transcription audio** (STU-015, plus tard) : candidats Scaleway (Whisper, fr-par), Gladia
  (France, temps réel) ou Voxtral de Mistral auto-hébergé.

## Conséquences

- STU-021 pose l'interface et le fournisseur API directe (dev), que la production refuse. Le
  fournisseur Bedrock UE (STU-084) est écrit et testé sur un compte AWS avant la mise en
  production (décision du 2026-11-11 : pas de dépense AWS pendant le développement).
- STU-016 (dépôt de fichiers) cible l'Object Storage Scaleway fr-par.
- Avant la mise en production : vérifier les prix (Scaleway, Bedrock UE, dont l'éventuel surcoût
  du profil géographique), signer les DPA (Scaleway, AWS), configurer les politiques IAM, décider
  de la haute disponibilité de la base, du ClamAV (conteneur dédié ou dans le worker) et d'une
  éventuelle certification pour les établissements scolaires.
- Si Anthropic ouvre le traitement dans l'UE sur l'API directe, elle pourra remplacer Bedrock :
  nouvel ADR.
- CLAUDE.md : la ligne « Données » mentionne Redis/Valkey ; le développement local reste en
  Valkey.
