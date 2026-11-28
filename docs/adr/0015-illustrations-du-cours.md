# ADR-0015 — Illustrations du cours

- **Statut** : Accepté
- **Date** : 2026-11-28
- **Tickets** : STU-100 (essai), STU-101
- **Complète** : ADR-0012 (lecture des documents), ADR-0014 (fiche de révision)

## Contexte

Les schémas, cartes et dessins d'un cours disparaissaient dans Studia : la lecture d'une photo
ne garde que le texte (un schéma devient une ligne « [Figure : …] »), et l'affichage refuse toute
image (`UiMarkdown`). L'utilisateur trouve les fiches trop pauvres sans elles. Une illustration
inventée par un modèle d'images serait invérifiable et sortirait de l'UE : on ne montre que celles
du cours de l'élève.

Essai STU-100, sur 5 photos d'un cahier d'anglais : le modèle rapide (Haiku) situe les
illustrations sur 5 pages sur 5, jusqu'à 25 petites vignettes par page, pour environ 0,07 centime
par page ; le modèle par défaut se trompe sur 2 pages et coûte 14 fois plus.

## Décision

### Repérer, découper, ranger à part

Pendant la lecture d'une photo (ADR-0012), le worker demande en parallèle au modèle rapide où sont
les illustrations (`FIGURES_PROMPT`, `figures-v1`, tâche `locate_figures`). Le modèle rend, pour
chacune, une zone en millièmes de l'image, une courte description et si elle est décorative.
`parseFigures` écarte une zone mal formée, minuscule ou qui couvre presque toute la page, et range
les autres dans l'ordre de lecture (30 au plus).

Chaque zone est découpée avec une marge de 1,5 % dans la **photo nettoyée** (STU-094 : sans
métadonnées), réduite à 1 200 px, réencodée en JPEG, puis rangée à part dans le stockage, à une clé
tirée du document (`documents/<élève>/<document>/figures/<n>`, `figureKey`). La table
`document_figures` (RLS via le document, lecture seule pour l'élève) garde le rang, la page, la
description, la nature décorative et les dimensions ; jamais la clé.

Le repérage n'est qu'un plus : réponse illisible, panne, zone impossible à découper ou stockage en
panne pendant l'écriture des illustrations, la lecture du texte aboutit quand même, sans elles
(journal `figures_not_saved`). Son coût s'ajoute à celui de la lecture du document, gratuite pour
l'élève.

### Aucune illustration ne survit au document

Les objets des illustrations sont écrits pendant que la ligne du document est verrouillée par
l'enregistrement de la lecture (`completeDocumentIngest`, `writeFigures`). La suppression par l'API
efface les fichiers, la ligne (qui attend ce verrou), puis les fichiers une seconde fois. Les rangs
ne sont pas relus en base : tous les rangs possibles (1 à 30) sont effacés, un objet absent ne fait
pas d'erreur. Une illustration écrite pendant la suppression ne peut donc pas rester orpheline.
Les écritures se font par lots de 5, pour ne pas garder la ligne verrouillée trop longtemps. Une
nouvelle lecture efface les rangs au-delà de ceux qu'elle écrit ; une écriture interrompue efface
ce qu'elle avait déjà écrit avant d'enregistrer le texte seul. Pour un PDF, la suppression ne
parcourt pas les rangs d'illustrations.

### Lecture

- `GET /v1/documents/:id/figures` : la liste (rang, page, description, décorative, dimensions).
- `GET /v1/documents/:id/figures/:n` : l'image, seulement si la ligne existe ; mêmes protections
  que la photo du cours (propriétaire seul, `image/jpeg` vérifié sur le contenu, `no-store`,
  `nosniff`, `sandbox`), 120 lectures par minute.

La description vient du modèle d'après une image de l'élève : donnée non fiable, affichée comme
texte (texte alternatif), jamais interprétée.

### Affichage

- **Cours** : sous le texte de chaque page, une galerie compacte de ses illustrations, hors
  décorations (elles restent visibles sur la photo). Une illustration n'est jamais agrandie
  au-delà de sa taille réelle.
- **Fiche de cours** (`notes-v2`) : le worker passe au modèle la liste des illustrations non
  décoratives (`documentFiguresFor`) dans un bloc `<figures>` du message, en JSON aux chevrons
  échappés : une description ne peut pas refermer le bloc ni passer pour une consigne. Un point de
  partie peut citer une illustration par son rang (`NotePoint.figure`). `parseNotes` ne la garde
  que si elle existe, n'est pas décorative, est sur la page du passage cité et n'a pas déjà été
  donnée à un autre point ; sinon le point reste, sans elle. L'essentiel et la fiche méthode n'en
  citent jamais. Une panne de lecture des illustrations ne fait pas échouer la fiche.
- Rendu par un composant dédié (`StudyCourseFigure`), jamais par une image Markdown
  (`UiMarkdown` refuse toujours les images). Introuvable (cours supprimé, erreur) : masquée.

## Conséquences

- Essai réel (5 pages d'un cahier d'anglais) : une couverture donne 1 illustration ; une page
  d'alphabet illustré, 25 vignettes, montrées en galerie. Cette page étant classée « exercices »,
  sa fiche méthode n'en cite aucune, comme prévu.
- Une lecture coûte un appel de plus au modèle rapide.
- Les illustrations sont effacées avec le cours ; la purge RGPD (STU-055) passe par la même
  suppression.

## Reste à faire

- Essai sur des schémas dessinés à la main (géométrie, SVT) et banc d'essai dans
  `packages/prompts/evals`.
- PDF scannés (STU-092) : une passe de repérage par page.
- Placer chaque vignette à côté du mot qu'elle illustre dans le texte du cours (aujourd'hui en
  galerie sous la page).
