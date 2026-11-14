# ADR-0011 — Dépôt de fichiers

- **Statut** : Accepté
- **Date** : 2026-11-14
- **Tickets** : STU-016
- **Complète** : ADR-0002 (hébergement et résidence des données)

## Contexte

Tout le produit part d'un document déposé une fois (« upload once, generate many »). Les
fichiers viennent de mineurs, depuis un téléphone, et peuvent peser jusqu'à 100 Mo. Un fichier
déposé est une donnée non fiable : son nom, son extension et le type annoncé par le navigateur
ne prouvent rien.

## Décision

### Envoi direct au stockage, en trois temps

1. **Annonce** — `POST /v1/documents` (`{ filename, mime, bytes }`). L'API contrôle le type et la
   taille annoncés, crée la ligne `documents` sous la RLS de l'élève et répond avec une URL
   signée (PUT, 15 minutes).
2. **Envoi** — le navigateur envoie le fichier directement au stockage. Il ne passe ni par le
   site ni par l'API. Le type et la taille annoncés font partie de la signature : un envoi
   différent est refusé par le stockage.
3. **Contrôle** — `POST /v1/documents/:id/complete`. L'API copie le fichier de la zone d'arrivée
   (`incoming/<élève>/<document>`) vers sa place définitive (`documents/<élève>/<document>`),
   efface l'arrivée, puis contrôle la copie : taille réelle et type réel, lu dans les premiers
   octets (`sniffMime`). Le fichier refusé est effacé avec sa ligne.

La copie avant contrôle est voulue : l'URL d'envoi reste valable quelques minutes, et sans elle
l'élève pourrait remplacer le fichier après le contrôle. Elle ne donne accès qu'à la zone
d'arrivée.

### Ce qui est accepté

| Type                    | Taille maximale |
| ----------------------- | --------------- |
| Image JPEG, PNG ou WebP | 20 Mo           |
| PDF                     | 100 Mo          |

Source unique : `UPLOAD_TYPES` (`@studia/schemas`), reprise par la fonction SQL. Le type retenu
est le type réel : une image JPEG nommée `.png` est enregistrée comme JPEG. Les fichiers SVG et
HTML ne sont pas acceptés (contenu actif).

### Enregistrement en base

L'élève ne peut pas écrire les champs techniques d'un document (`storage_key`, `mime`, `bytes`
vérifiés, `retention_until`). La fonction `studia_confirm_upload` (SECURITY DEFINER, appelée
sous `withUser`) est le seul chemin : elle vérifie le propriétaire, calcule elle-même la clé de
stockage, revérifie type et taille, et ne s'applique qu'une fois. Le fichier brut est gardé
30 jours (`retention_until`).

### Garde-fous

- Accès complet requis (âge déclaré, consentement parental si moins de 15 ans) : même fonction
  que la policy d'insertion.
- 20 annonces par minute et 100 par heure par compte ; 10 dépôts en attente au plus.
- Un seul contrôle à la fois par document (verrou consultatif Postgres), 60 contrôles par
  minute et par compte.
- Suppression : le fichier d'abord, la ligne ensuite. Stockage en panne → la ligne reste.
- Un PDF est reconnu à son en-tête dans les tout premiers octets, pas plus loin.
- La clé de stockage n'est jamais envoyée au navigateur. Aucune lecture publique du stockage.
- Stockage en panne ou non configuré : `503 storage_unavailable`, rien n'est enregistré.

### Stockage

Interface `ObjectStore` (`@studia/storage`) : S3 en vrai, mémoire dans les tests de l'API.
Signature des requêtes par `aws4fetch` (sans dépendance), adressage par chemin. En développement
et en CI : SeaweedFS (`docker-compose`, port 58333), contre lequel la signature est testée. En
production : stockage S3 hébergé en UE (ADR-0002), en HTTPS, bucket privé provisionné.

## Conséquences

- Le bucket de production doit autoriser le site en CORS (PUT, en-tête `content-type`), et la
  politique de sécurité du site doit autoriser l'envoi vers le stockage (écran de dépôt).
- Règle CORS du bucket de production, à poser à son provisionnement : origine = l'origine exacte
  du site (ni joker ni reprise de l'origine reçue), méthode `PUT` seulement, en-tête de requête
  `content-type` seulement, sans identifiants (`Access-Control-Allow-Credentials` absent). Le
  navigateur n'envoie aucun cookie au stockage. Le stockage local (SeaweedFS, développement et
  CI) accepte toute origine : il n'écoute que sur `127.0.0.1` et ne contient que des données de
  test ; ses identifiants, publics dans le dépôt, ne servent jamais ailleurs.
- Le site n'a pas encore de politique de sécurité de contenu (ticket à part). Quand elle
  arrivera, `connect-src` devra contenir l'origine du stockage en plus de `'self'`.
- Écran de dépôt (`/documents`) : contrôle local du type et de la taille pour répondre tout de
  suite, un fichier envoyé à la fois, dix en file au plus, progression, annulation. Ces contrôles
  sont un confort : seule l'API décide. Le navigateur n'envoie au stockage que l'en-tête
  `content-type` du type annoncé. Un dépôt annoncé qui échoue ou est annulé est supprimé
  aussitôt, pour ne pas compter parmi les dépôts en attente ; si la réponse du contrôle se perd,
  l'écran relit le document avant de conclure à un échec.
- Un fichier compte deux écritures (arrivée puis copie) : coût négligeable devant la garantie.

## Reste à faire

- **Antivirus (ClamAV)** avant toute mise en production : ticket à part.
- **Nombre de pages d'un PDF** (300 au plus) : contrôlé à l'extraction, par le worker Python.
- **Purge** : dépôts jamais confirmés, fichiers de la zone d'arrivée, fichiers bruts de plus de
  30 jours, fichiers restés après une panne (ticket de rétention). Une règle d'expiration du
  bucket sur `incoming/` couvre l'arrivée.
- **Quota de stockage par élève**, selon l'offre.
- **Lecture des fichiers** (ticket d'affichage) : type fixé par la base, `nosniff`,
  téléchargement forcé pour les PDF, extraction dans le worker isolé. Le contrôle des premiers
  octets n'écarte pas un fichier valide sous deux formats à la fois.
- La purge de la zone d'arrivée se fait par âge des objets, pas d'après les lignes : une URL
  d'envoi reste utilisable jusqu'à son expiration, même après un refus ou une suppression.
- Audio, diaporamas et photos HEIC : avec leurs tickets d'ingestion.
