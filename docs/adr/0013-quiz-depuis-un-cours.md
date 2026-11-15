# ADR-0013 — Quiz tiré d'un cours déposé

- **Statut** : Accepté
- **Date** : 2026-11-15
- **Tickets** : STU-030
- **Complète** : ADR-0008 (générations et crédits), ADR-0012 (lecture des documents)

## Contexte

Un cours déposé et lu (ADR-0012) ne sert encore à rien pour s'entraîner. Les générations
existantes (solution, exercice guidé) partent d'un énoncé tapé. Le quiz est la première
génération qui part d'un document.

## Décision

### Une génération peut partir d'un document

`POST /v1/generations` accepte `{ type: "quiz", documentId }`. La fonction SQL
`studia_start_generation` reçoit le document : elle vérifie qu'il est à l'élève et déjà lu, puis
réserve le crédit, dans la même transaction. Un quiz n'a pas d'énoncé ; une solution ou un
exercice guidé n'a pas de document. « Inconnu », « à quelqu'un d'autre » et « pas encore lu »
donnent la même réponse (`document_not_ready`, 404).

Un crédit par quiz, rendu si le quiz n'aboutit pas : rien n'est montré avant la fin.

### Le worker écrit le quiz, le vérifie, puis l'enregistre

1. Il relit le texte du cours (`documentPagesFor`) : supprimé ou vide depuis la demande →
   `document_unavailable`. Plus de 60 000 caractères → `document_too_long` ; jamais de coupe
   silencieuse.
2. Le texte du cours est classé par la modération avant l'appel principal (ADR-0010, ADR-0012).
3. Prompt versionné `QUIZ_PROMPT` (`quiz-v2`, modèle par défaut). Le document est passé dans le
   bloc `<document>` du client, jamais dans les consignes. Cinq questions : QCM à quatre
   propositions et vrai/faux. Le modèle dit d'abord ce que le document fait travailler
   (`objective`, montré à l'élève) et sa nature (`kind`), voir « Leçon ou exercices ».
4. `parseQuiz` valide la réponse en entier (`Quiz`, Zod). Une question est écartée si elle est
   mal formée ou si sa citation (20 caractères au moins) ne se retrouve pas mot pour mot dans
   le cours (espaces, apostrophes et casse mis à part). Le passage enregistré est celui du
   cours, pas la chaîne écrite par le modèle. Moins de trois questions restantes → `invalid_output`.
   Le rang de la page vient de la recherche de la citation, pas du modèle. Les propositions d'un
   QCM sont mélangées.

5. Le quiz écrit par le modèle (énoncés, propositions, explications) est classé à son tour
   avant d'être enregistré : un cours piégé peut faire écrire autre chose que des questions de
   cours, et une citation exacte ne dit rien du reste. Pour une génération à partir d'un
   document, une modération en panne ou sans verdict net vaut refus (`moderation_failed`),
   avec remboursement.

### Leçon ou exercices

Un élève dépose autant de feuilles d'exercices que de leçons. Interroger le contenu d'un texte à
trous n'a aucun sens, et une feuille de calculs n'a aucune phrase à citer (`quiz-v1` échouait
sur l'une et se trompait de cible sur l'autre).

- `lesson` : questions sur le contenu, citation obligatoire et vérifiée, aucune connaissance
  extérieure.
- `practice` : de **nouveaux** exercices sur la même compétence, avec d'autres nombres ou
  d'autres phrases. Jamais ceux du document : ce sont les devoirs de l'élève, le quiz n'en donne
  pas les réponses. Pas de citation exigée : la réponse vient d'une règle ou d'un calcul.
  L'exercice pris pour modèle est gardé s'il se retrouve dans le document.
- Nature illisible : traitée comme une leçon, le cas le plus strict.

L'objectif est affiché en tête du quiz (« Tu t'entraînes sur : … ») : l'élève voit ce que le quiz
a compris de son document, et s'il s'est trompé de cible.

`parseQuiz` écarte aussi, pour des exercices, toute question qui reprend le document : l'énoncé
entier, un calcul entre `$…$` ou une phrase entre guillemets qui s'y trouve. L'interdiction ne
repose donc pas sur le seul prompt.

La langue des consignes et des explications est celle de l'élève (`users.locale`, mise à jour
avec la langue de l'interface à la création du quiz), pas celle du document : un exercice
d'anglais s'explique en français à un élève francophone. Ce qui est étudié reste dans la langue
du document.

Un document piégé peut forcer la nature « exercices » et faire écrire des questions sans lien
avec lui : la modération de la sortie écarte ce qui est nuisible, pas ce qui est faux ou hors
sujet. Le risque est borné tant qu'un quiz n'est vu que par l'élève qui a déposé le document ;
à revoir avant tout partage de documents ou de quiz (espace enseignant).

Limite assumée : pour des exercices, le corrigé n'a plus le garde-fou de la citation. Le prompt
exige une seule réponse possible et le détail du calcul ou de la règle dans l'explication. Une
vérification automatique des calculs numériques reste à faire.

### Citation sans découpage

La règle d'architecture veut que chaque artefact cite ses `chunk_id`. Le découpage du cours
(STU-019) n'existe pas encore : une question cite ici une phrase du cours et le rang de sa page.
C'est un écart assumé, borné aux cours courts ; STU-019 remplacera la citation par des `chunk_id`
et lèvera la limite de longueur.

### Correction à l'écran, score non enregistré

`GET /v1/quizzes/:id` rend le quiz avec ses bonnes réponses. L'écran corrige une question à la
fois : verdict, explication, passage du cours. Rien n'est caché à l'élève : c'est un
entraînement, pas un contrôle. Le score n'est pas enregistré ; le suivi de maîtrise viendra avec
le quiz adaptatif (STU-075).

L'écran relit le quiz toutes les 1,5 seconde pendant sa préparation plutôt que de suivre le flux
SSE : le quiz arrive d'un bloc, il n'y a rien à montrer au fil de l'eau.

### Données non fiables

Questions, propositions, explications et citations viennent du modèle, d'après un document de
l'élève : elles passent par `UiMarkdown` (HTML échappé, ni lien ni image, DOMPurify) et ne sont
pas rendues côté serveur. L'API ne rend ni coût, ni modèle, ni trace de modération.

## Conséquences

- `generations.document_id` est renseigné pour un quiz ; si le cours est supprimé ensuite, le
  quiz reste lisible, sans lien vers le cours.
- Un quiz garde des extraits du cours (citations, questions) après la suppression de celui-ci :
  la purge RGPD devra les effacer avec le cours (STU-055).
- `GET /v1/quizzes/:id` est limité à 120 lectures par minute et par compte.
- Un quiz n'apparaît pas dans l'historique des exercices (`GET /v1/generations`).
- Une proposition faite d'une seule formule est nommée par sa source LaTeX pour les lecteurs
  d'écran.

## Reste à faire

- Réponse courte, corrigée par le modèle.
- Vérification automatique des corrigés numériques ; choix laissé à l'élève entre « sur le
  contenu » et « sur la méthode » pour un document mixte ou un texte de compréhension.
- Liste des quiz d'un cours, score enregistré, quiz adaptatif (STU-075).
- Citations par `chunk_id` et cours longs (STU-019).
