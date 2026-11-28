# ADR-0012 — Lecture des documents déposés

- **Statut** : Accepté
- **Date** : 2026-11-15
- **Tickets** : STU-018, STU-094, STU-098
- **Complète** : ADR-0011 (dépôt de fichiers), ADR-0008 (générations)

## Contexte

Un document déposé (ADR-0011) n'est qu'un fichier. Toute génération doit partir de son texte
(`documents` → `document_pages` → `chunks`), jamais du fichier brut. Les élèves déposent surtout
des photos de cahier prises au téléphone : écriture manuscrite, formules, schémas.

## Décision

### Une photo est recopiée par le modèle

1. **Mise en file** — après le contrôle du fichier (`POST /v1/documents/:id/complete`), l'API
   dépose un job dans la file `ingest` (un job par document, identifiant du job = identifiant du
   document, trois essais). File indisponible : le dépôt reste acquis.
2. **Préparation** — le worker lit le fichier dans le stockage (taille bornée), le redresse et
   le réencode en JPEG avec `sharp`. Le réencodage ne garde aucune métadonnée (position GPS,
   appareil, date, XMP, IPTC) : rien de tout cela ne part chez le fournisseur du modèle.
   **Fichier stocké (STU-094)** : la photo déposée est aussitôt remplacée, à la même clé, par
   une copie nettoyée (4096 px au plus grand côté, JPEG) ; `documents.mime` et `bytes` suivent
   (`replaceDocumentFile`, sous le jeton de la prise en charge). Une copie qui dépasserait la
   limite de dépôt est remplacée par la copie réduite. L'objet est écrit pendant que la ligne
   est verrouillée (`SELECT … FOR UPDATE`), et seulement si la lecture est toujours celle de ce
   worker ; la suppression par l'API efface le fichier, la ligne (qui attend ce verrou), puis
   le fichier une seconde fois : une copie ne survit jamais à son document. Arrêt entre
   l'écriture et la validation : le fichier est déjà nettoyé, la ligne garde l'ancien type
   jusqu'au nouvel essai, qui la corrige. Le modèle reçoit une copie réduite (2000 px), tirée
   de la copie nettoyée.
3. **Transcription** — prompt versionné `TRANSCRIBE_PROMPT` (`packages/prompts`, tâche
   `transcribe`, modèle par défaut). Le modèle recopie en Markdown, formules en LaTeX ; il ne
   résume pas, ne corrige pas, ne résout rien. Une page sans texte lisible donne un marqueur
   fixe, traité comme un échec.
4. **Enregistrement** — le texte devient une ligne de `document_pages`, le document passe à
   `ready`. Sinon `failed`, avec un code dans `documents.error` : `unreadable`, `too_long`,
   `unsupported`, `unavailable`. Jamais de message libre.

Statuts : `uploaded` (reçu, en attente) → `processing` → `ready` ou `failed`. Seul le worker
(rôle propriétaire) écrit le statut et les pages ; l'élève les lit sous RLS.

### Gratuit pour l'élève, coût suivi

La lecture ne coûte aucun crédit : un crédit = une génération (ADR-0008). Le modèle utilisé et
le coût estimé sont notés sur le document (`ingest_model`, `ingest_cost_micro_eur`), y compris
après un échec. Les limites du dépôt (ADR-0011) bornent l'abus, avec un plafond propre aux
photos : 60 annonces par jour et par compte.

### Le texte lu est une donnée non fiable

- Dans le prompt : l'image est une donnée à recopier, jamais une consigne. Une phrase adressée
  à une IA est recopiée comme du texte. Aucun outil n'est exposé au modèle.
- À l'affichage : `UiMarkdown` (HTML échappé, ni lien ni image, DOMPurify). Le texte n'est pas
  rendu côté serveur.
- Dans les journaux : identifiant du document, modèle, coût, code d'échec. Jamais le texte.

### Modération

Le texte lu n'est pas classé à cette étape : il n'est montré qu'à son propriétaire, qui a
lui-même déposé la photo. Il sera classé au moment où il sert à une génération (ADR-0010), comme
tout texte de l'élève.

### Pannes

- Panne passagère (modèle saturé, stockage injoignable) : la file réessaie ; au dernier essai,
  `failed` / `unavailable`.
- Balai du worker, toutes les cinq minutes : une lecture `processing` depuis plus de 15 minutes
  passe en échec ; une photo reçue jamais mise en file y est remise.
- Document supprimé pendant la lecture : rien n'est écrit.
- Chaque prise en charge porte un jeton (`ingest_started_at`). Si le document est repris
  entre-temps (job rejoué, balai), seul le dernier preneur peut enregistrer un texte ou un échec.
- Mémoire du worker : image refusée avant décodage au-delà de 50 millions de pixels, deux
  lectures à la fois, pas de cache entre deux photos.

## Conséquences

- Le worker a besoin du stockage (`S3_*`, mêmes variables que l'API) et de `sharp` (binaire
  natif, externe au bundle, installé par `pnpm deploy --prod`).
- Le fichier **stocké** ne garde aucune métadonnée dès sa première lecture. Une photo
  illisible (`sharp` ne sait pas la décoder) est effacée du stockage dès l'échec enregistré.
  Seul reste l'original dont l'écriture de la copie a échoué au dernier essai (`unavailable`,
  journalisé `metadata_retained`), jusqu'à la purge (30 jours). Entre le dépôt et la lecture
  (quelques secondes), l'original est en place.
- `GET /v1/documents/:id/file` (STU-098) rend la photo du cours à son propriétaire, une fois lue
  (`ready`) : c'est alors la copie nettoyée. Relayée par l'API (la clé de stockage ne part pas au
  navigateur), type tiré du contenu (`sniffMime`, image seulement), `no-store`, `nosniff`,
  `sandbox`, 30 lectures par minute. Les photos lues avant STU-094 (développement seulement)
  gardent leurs métadonnées : rattrapage à faire avant la production (STU-102).
- `GET /v1/documents/:id/pages` rend le texte lu ; `DocumentSummary` porte `reading` et
  `readingError`. L'écran `/documents` suit la lecture et mène à `/documents/:id`.
- En production, l'appel au modèle passe par un fournisseur hébergé en UE (ADR-0002) : l'API
  Anthropic directe reste réservée au développement, sans données d'élèves.

## Reste à faire

- **PDF** : découpage en pages par le worker Python (PyMuPDF), texte natif quand il existe
  (STU-017), transcription sinon. Un PDF reçu est aujourd'hui listé comme « pas encore lu ».
- **Plafond de dépense global** du worker, et reprises du SDK du modèle désactivées pour ce
  travail (la file réessaie déjà).
- **Nouvel essai** d'une lecture en échec sans redéposer le fichier.
- **Relecture par l'élève** du texte lu, et capture de plusieurs pages (STU-073).
- **Découpage et index** (STU-019), puis génération d'exercices à partir du cours.
