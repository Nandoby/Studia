# ADR-0014 — Fiche de révision tirée d'un cours

- **Statut** : Accepté
- **Date** : 2026-11-28
- **Tickets** : STU-027
- **Complète** : ADR-0013 (quiz tiré d'un cours), ADR-0012 (lecture des documents), ADR-0008
  (générations et crédits)

## Contexte

Un cours déposé et lu ne donne encore qu'un quiz. L'élève qui révise a d'abord besoin de l'essentiel
de son cours, rangé et court : c'est l'écart le plus visible avec les applications concurrentes
(photo du cours → fiche → flashcards → quiz). La fiche est aussi la base des flashcards (STU-028) et
de la fiche modifiable par l'élève (STU-076).

## Décision

### Une génération `notes`, comme un quiz

`POST /v1/generations` accepte `{ type: "notes", documentId, locale? }`. La fonction SQL
`studia_start_generation` (migration 0019) traite `notes` comme `quiz` : document de l'élève, déjà
lu, non supprimé, puis réservation d'**un crédit**, rendu si la fiche n'aboutit pas (décision
utilisateur du 2026-11-28). Une fiche n'a pas d'énoncé, et jamais de mode examen.

Le worker suit le chemin du quiz : texte du cours relu (`documentPagesFor`), au plus 60 000
caractères sans coupe silencieuse, classé par la modération avant l'appel principal ; une modération
en panne ou sans verdict net vaut refus. Prompt versionné `NOTES_PROMPT` (`notes-v1`, tâche `notes`,
modèle par défaut), document passé dans le bloc `<document>` du client, jamais dans les consignes.
La fiche écrite par le modèle est validée en entier (`parseNotes`, Zod `Notes`), puis classée à son
tour avant d'être enregistrée. Rien n'est montré avant la fin.

### Leçon : fiche de cours, chaque point appuyé sur le cours

Le modèle décide de la nature du document (`lesson` ou `practice`). Un document qui mêle leçon et
exercices donne une fiche de cours sur la leçon (à l'inverse du quiz, qui fait alors travailler les
exercices).

Une fiche de cours a un titre, un objectif, de 1 à 8 parties dans l'ordre du cours, et « l'essentiel »
(3 à 5 points à relire avant un contrôle). Chaque point a un type (`definition` avec son terme, `rule`,
`fact`, `example`), un texte court, et **le passage du cours qui l'appuie, retrouvé mot pour mot**
(20 caractères au moins ; espaces, apostrophes et casse mis à part), comme une question de quiz
(décision utilisateur : vérification point par point). Un point sans passage retrouvé est écarté, une
partie vide disparaît avec lui, et un point en double n'est gardé qu'une fois. Moins de 3 points
restants : `invalid_output`, remboursé. Le passage enregistré et le rang de sa page viennent du
cours, jamais du modèle.

### Exercices : fiche méthode, jamais les devoirs

Une feuille d'exercices donne une fiche méthode : de 2 à 10 étapes générales, un exemple résolu
**nouveau** (autres nombres, autres phrases) et jusqu'à 5 erreurs fréquentes. Rien de ce qui est
montré ne doit reprendre un exercice du document : une étape ou une erreur fréquente qui en reprend
un est écartée, et un exemple qui en reprend un est retiré en entier (la fiche reste utile sans lui).

La détection est celle du quiz (`reusesDocument`, désormais dans `packages/prompts/src/source.ts`),
renforcée : chaque membre d'une égalité écrite entre `$…$` est aussi comparé au document. Sans cela,
« $5 - (-7) = 12$ » passait pour un calcul nouveau alors qu'il donne la réponse d'un devoir. Le
renforcement vaut aussi pour le quiz.

La comparaison unifie aussi la notation (`\frac{3}{4}` et `3/4`, `\times`, `\cdot` et `×`,
`\left(`, virgule décimale) et lit les formules entre `$…$`, `\(…\)` et `\[…\]`.

Le choix `lesson` / `practice` vient du modèle, donc d'un document non fiable : une feuille
d'exercices classée « leçon » échapperait à ces contrôles. Une fiche de cours écarte donc aussi tout
point qui résout un calcul du document que celui-ci ne résout pas lui-même (`solvesDocument`) ; un
exemple résolu par le cours reste permis. Limite connue : une réponse rédigée en toutes lettres,
sans formule, n'est pas détectée.

Comme pour le quiz, l'exemple résolu n'a pas le garde-fou de la citation : le prompt exige de vérifier
chaque calcul. La vérification automatique des calculs (STU-097) couvrira aussi la fiche.

### Langue

Titres, explications, étapes et erreurs fréquentes sont dans la langue de l'élève (`users.locale`) ;
ce qui est étudié (mots définis, exemples, citations) reste dans la langue du document.

### Lecture

`GET /v1/notes/:id` rend la fiche de l'élève (RLS), avec le titre de son cours s'il existe encore.
Même route que `GET /v1/quizzes/:id`, rendue générique (`course-artifacts.ts`) : résultat revalidé à
la lecture, génération bloquée depuis 15 minutes présentée comme un échec (`timeout`), ni coût, ni
modèle, ni trace de modération, 120 lectures par minute et par compte.

### Données non fiables

Tout le texte de la fiche vient du modèle, d'après un document de l'élève ; il est classé par la modération, passages du cours compris : affiché par `UiMarkdown`
(HTML échappé, ni lien ni image, DOMPurify), jamais rendu côté serveur. Un cours piégé peut faire
écrire une fiche fausse sans être nuisible : la modération ne l'arrête pas, la vérification des
passages limite ce qui est attribué au cours. Le risque reste borné tant qu'une fiche n'est vue que
par l'élève qui a déposé le document.

## Conséquences

- Écran `/fiche/:id` (seconde PR de STU-027) : relu toutes les 1,5 seconde pendant la préparation,
  comme le quiz. Leçon : l'essentiel, puis les parties ; le passage du cours de chaque point est
  montré à la demande. Exercices : la méthode, puis l'exemple, dont la correction ne s'affiche que
  quand l'élève la demande (il essaie d'abord). La page du cours propose la fiche en premier, le
  quiz ensuite.
- Une fiche garde des extraits du cours après sa suppression : la purge RGPD devra les effacer avec
  le cours (STU-055), comme pour le quiz.
- Une fiche n'apparaît pas dans l'historique des exercices (`GET /v1/generations`).
- Citation sans découpage, limitée aux cours courts : STU-019 remplacera les passages par des
  `chunk_id`, comme pour le quiz.

## Reste à faire

- Fiche modifiable par l'élève et niveau de détail (STU-076).
- Flashcards tirées de la fiche (STU-028).
- Liste des fiches d'un cours ; nouvelle fiche sans redemander un crédit quand le cours n'a pas changé.
