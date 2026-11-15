<script setup lang="ts">
// Dépôt de fichiers (STU-016, ADR-0011) : l'élève dépose une photo ou un PDF, le navigateur
// l'envoie directement au stockage, puis l'API le contrôle. Seuls les fichiers contrôlés
// apparaissent dans la liste. Une photo reçue est ensuite lue par l'application (STU-018) : la
// liste suit cette lecture et mène au texte obtenu.
import { DocumentList, UPLOAD_TYPES, type DocumentSummary } from "@studia/schemas";

definePageMeta({
  middleware: [
    "auth",
    // Accès complet requis (âge déclaré, accord parental si besoin) : sinon l'espace l'explique.
    () => {
      const { user } = useCurrentUser();
      if (user.value && user.value.access !== "full") return navigateTo(useLocalePath()("/espace"));
    },
  ],
});

const { t, locale } = useI18n();
const localePath = useLocalePath();

useSeoMeta({ title: () => t("documents.metaTitle"), robots: "noindex" });

/** Tailles maximales, écrites dans la langue de l'élève. */
const limits = computed(() => ({
  image: formatBytes(UPLOAD_TYPES["image/jpeg"].maxBytes, locale.value),
  pdf: formatBytes(UPLOAD_TYPES["application/pdf"].maxBytes, locale.value),
}));
const errorText = (error: UploadError) => t(`documents.errors.${error}`, limits.value);

async function focusOn(id: string) {
  await nextTick();
  document.getElementById(id)?.focus();
}

/** Ce qui vient de se passer, lu par les lecteurs d'écran (une annonce à la fois). */
const announcement = ref("");
async function announce(text: string) {
  // Vidée d'abord : deux annonces identiques de suite sont lues toutes les deux.
  announcement.value = "";
  await nextTick();
  announcement.value = text;
}

// --- Documents reçus.
const documents = ref<DocumentSummary[]>([]);
const listState = ref<"loading" | "ready" | "failed">("loading");

async function loadDocuments() {
  listState.value = documents.value.length ? "ready" : "loading";
  try {
    const fetched = DocumentList.parse(await $fetch("/v1/documents")).documents;
    // Un fichier reçu pendant le chargement reste en tête : la liste ne l'écrase pas.
    const known = new Set(fetched.map((d) => d.id));
    documents.value = [...documents.value.filter((d) => !known.has(d.id)), ...fetched];
    listState.value = "ready";
  } catch (err) {
    if (httpStatusOf(err) === 401) return navigateTo(localePath("/connexion"));
    // Les documents déjà affichés (reçus à l'instant) restent visibles.
    listState.value = documents.value.length ? "ready" : "failed";
  }
}
onMounted(loadDocuments);

// --- Lecture des photos reçues : la liste est relue tant qu'une lecture est en cours.
let polls = 0;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
/** Page quittée : une relecture encore en vol ne touche plus à rien et n'en relance aucune. */
let left = false;
const reading = computed(() => documents.value.some(isReading));

async function pollReadings() {
  pollTimer = undefined;
  try {
    const fetched = DocumentList.parse(await $fetch("/v1/documents")).documents;
    if (left) return;
    const merged = mergeReadings(documents.value, fetched);
    documents.value = merged.documents;
    for (const doc of merged.finished) {
      void announce(
        doc.reading === "ready"
          ? t("documents.reading.readyAnnounce", { name: doc.title })
          : t("documents.reading.failedAnnounce", {
              name: doc.title,
              reason: t(`documents.reading.failed.${doc.readingError ?? "unavailable"}`),
            }),
      );
    }
  } catch (err) {
    if (left) return;
    if (httpStatusOf(err) === 401) return navigateTo(localePath("/connexion"));
    // Panne passagère : on réessaie au passage suivant.
  }
  schedulePoll();
}
function schedulePoll() {
  // Au-delà, on cesse d'attendre : l'état sera à jour au prochain affichage de la page.
  if (left || pollTimer || !reading.value || polls >= READING_POLL_MAX) return;
  polls++;
  pollTimer = setTimeout(() => void pollReadings(), READING_POLL_MS);
}
watch(reading, (active) => {
  if (active) schedulePoll();
});
onBeforeUnmount(() => {
  left = true;
  clearTimeout(pollTimer);
});

/** Ce que l'application a fait du fichier : en cours de lecture, lu, ou pourquoi elle n'a pas pu. */
const readingText = (doc: DocumentSummary) =>
  doc.reading === "failed"
    ? t(`documents.reading.failed.${doc.readingError ?? "unavailable"}`)
    : t(`documents.reading.${doc.reading}`);

const dateFormat = computed(
  () => new Intl.DateTimeFormat(locale.value, { day: "numeric", month: "long" }),
);
const describe = (doc: DocumentSummary) =>
  [
    t(doc.kind === "pdf" ? "documents.list.kindPdf" : "documents.list.kindImage"),
    formatBytes(doc.bytes, locale.value),
    dateFormat.value.format(new Date(doc.createdAt)),
  ].join(" · ");

// --- Dépôt.
const { items, add, cancel } = useDocumentUpload({
  onReceived(received, item) {
    // La ligne d'envoi va disparaître : si le focus y était, il repart du bouton de dépôt.
    if (document.activeElement?.id === `envoi-${item.key}`) void focusOn("choisir");
    documents.value = [received, ...documents.value.filter((d) => d.id !== received.id)];
    listState.value = "ready";
    // Nouveau dépôt : on recommence à attendre, même si une lecture précédente a traîné.
    polls = 0;
    schedulePoll();
    void announce(t("documents.uploads.received", { name: item.name }));
  },
  onFailed(item, error) {
    void announce(t("documents.uploads.failed", { name: item.name, reason: errorText(error) }));
  },
  onRefused(reason) {
    void navigateTo(localePath(reason === "signed_out" ? "/connexion" : "/espace"));
  },
});

const picker = useTemplateRef<HTMLInputElement>("picker");
const tooMany = ref(false);

function addFiles(list: FileList | null | undefined) {
  const { kept, dropped } = takeFiles(Array.from(list ?? []), items.value.length);
  tooMany.value = dropped > 0;
  if (dropped > 0) void announce(t("documents.drop.tooMany", { max: MAX_FILES_QUEUED }));
  add(kept);
}

function onPicked() {
  addFiles(picker.value?.files);
  // Vidé : choisir de nouveau le même fichier doit relancer un envoi.
  if (picker.value) picker.value.value = "";
}

/** Un fichier survole la zone de dépôt. */
const over = ref(false);
const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;

function onDragOver(event: DragEvent) {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  over.value = true;
}
function onDragLeave(event: DragEvent) {
  // Le survol d'un élément intérieur déclenche aussi « leave » : on ne réagit qu'à la vraie sortie.
  const zone = event.currentTarget as HTMLElement;
  if (!zone.contains(event.relatedTarget as Node | null)) over.value = false;
}
function onDrop(event: DragEvent) {
  if (!carriesFiles(event)) return;
  event.preventDefault();
  over.value = false;
  addFiles(event.dataTransfer?.files);
}

// Lâché à côté de la zone, un fichier s'ouvrirait dans l'onglet à la place de la page.
function ignoreStrayFile(event: DragEvent) {
  if (carriesFiles(event)) event.preventDefault();
}
onMounted(() => {
  window.addEventListener("dragover", ignoreStrayFile);
  window.addEventListener("drop", ignoreStrayFile);
});
onBeforeUnmount(() => {
  window.removeEventListener("dragover", ignoreStrayFile);
  window.removeEventListener("drop", ignoreStrayFile);
});

/** Annule un envoi ou retire un refus ; le focus passe à la ligne voisine, sinon au bouton de dépôt. */
async function withdraw(key: number) {
  const index = items.value.findIndex((item) => item.key === key);
  const neighbour = items.value[index + 1] ?? items.value[index - 1];
  cancel(key);
  await focusOn(neighbour ? `envoi-${neighbour.key}` : "choisir");
}

// --- Suppression, en deux temps : la demande, puis la confirmation.
const confirming = ref<string | null>(null);
const deleting = ref(false);
async function askDelete(id: string) {
  confirming.value = id;
  await focusOn(`confirmer-${id}`);
}
async function keep(id: string) {
  confirming.value = null;
  await focusOn(`supprimer-${id}`);
}
async function remove(target: DocumentSummary) {
  if (deleting.value) return;
  deleting.value = true;
  try {
    // Déjà supprimé ailleurs (autre onglet) : le résultat voulu est atteint.
    await $fetch(`/v1/documents/${target.id}`, { method: "DELETE" }).catch((err: unknown) => {
      if (httpStatusOf(err) !== 404) throw err;
    });
    documents.value = documents.value.filter((d) => d.id !== target.id);
    confirming.value = null;
    void announce(t("documents.list.deleted", { name: target.title }));
    // Le bouton vient de disparaître : le focus repart du titre de la liste.
    await focusOn("documents-recus");
  } catch (err) {
    if (httpStatusOf(err) === 401) return navigateTo(localePath("/connexion"));
    void announce(t("documents.list.deleteError", { name: target.title }));
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <section class="frame grid grid-cols-12 gap-x-4 pt-10 pb-24 md:gap-x-6 md:pt-[8vh] md:pb-40">
    <div class="col-span-12 flex flex-col gap-10 lg:col-span-8 lg:col-start-3">
      <header class="flex flex-col gap-4">
        <h1 class="text-title">{{ t("documents.title") }}</h1>
        <p class="max-w-[44ch] text-statement">{{ t("documents.lead") }}</p>
      </header>

      <!-- Zone de dépôt : le glisser-déposer est un raccourci, le bouton fait la même chose. -->
      <div
        data-testid="depot"
        class="flex flex-col items-start gap-4 rounded-card border-2 border-dashed p-6 forced-colors:border-solid md:p-8"
        :class="
          over ? 'border-ink bg-highlight [--focus:var(--ink)]' : 'border-border-strong bg-surface'
        "
        @dragenter="onDragOver"
        @dragover="onDragOver"
        @dragleave="onDragLeave"
        @drop="onDrop"
      >
        <p class="text-statement text-ink">{{ t("documents.drop.title") }}</p>
        <input
          ref="picker"
          type="file"
          multiple
          hidden
          data-testid="fichiers"
          :accept="UPLOAD_ACCEPT"
          @change="onPicked"
        />
        <UiButton id="choisir" size="lg" @click="picker?.click()">
          {{ t("documents.drop.choose") }}
        </UiButton>
        <p class="text-sm" :class="over ? 'text-ink' : 'text-ink-muted'">
          {{ t("documents.drop.hint", limits) }}
        </p>
        <p v-if="tooMany" class="font-medium text-ink">
          {{ t("documents.drop.tooMany", { max: MAX_FILES_QUEUED }) }}
        </p>
      </div>

      <!-- Région toujours présente, annoncée à son remplissage : reçu, refusé, supprimé. -->
      <p aria-live="polite" class="sr-only">{{ announcement }}</p>

      <section v-if="items.length" aria-labelledby="envois" class="flex flex-col gap-4">
        <h2 id="envois" class="text-statement">{{ t("documents.uploads.title") }}</h2>
        <ul class="flex flex-col gap-3">
          <li
            v-for="item in items"
            :key="item.key"
            class="flex flex-col gap-3 rounded-card bg-surface px-5 py-4 forced-colors:border"
          >
            <div class="flex items-start justify-between gap-4">
              <span class="min-w-0 font-medium break-words text-ink">{{ item.name }}</span>
              <UiButton
                :id="`envoi-${item.key}`"
                variant="secondary"
                size="sm"
                :aria-label="
                  t(
                    item.phase === 'failed'
                      ? 'documents.uploads.dismissName'
                      : 'documents.uploads.cancelName',
                    { name: item.name },
                  )
                "
                @click="withdraw(item.key)"
              >
                {{
                  t(
                    item.phase === "failed"
                      ? "documents.uploads.dismiss"
                      : "documents.uploads.cancel",
                  )
                }}
              </UiButton>
            </div>
            <p v-if="item.phase === 'failed' && item.error" class="font-medium text-danger">
              {{ errorText(item.error) }}
            </p>
            <template v-else-if="item.phase === 'sending'">
              <progress
                class="bar"
                max="100"
                :value="item.percent"
                :aria-label="t('documents.uploads.progress', { name: item.name })"
              />
              <p class="text-sm text-ink-muted">
                {{ t("documents.uploads.sending", { percent: item.percent }) }}
              </p>
            </template>
            <p v-else class="text-sm text-ink-muted">
              {{
                t(
                  item.phase === "checking"
                    ? "documents.uploads.checking"
                    : "documents.uploads.waiting",
                )
              }}
            </p>
          </li>
        </ul>
      </section>

      <section aria-labelledby="documents-recus" class="flex flex-col gap-4">
        <h2 id="documents-recus" tabindex="-1" class="text-statement focus:outline-none">
          {{ t("documents.list.title") }}
        </h2>
        <p v-if="listState === 'loading'" role="status" class="text-ink-muted">
          {{ t("documents.list.loading") }}
        </p>
        <div v-else-if="listState === 'failed'" class="flex flex-col items-start gap-3">
          <p class="font-medium text-danger">{{ t("documents.list.loadError") }}</p>
          <UiButton variant="secondary" @click="loadDocuments">
            {{ t("documents.list.retry") }}
          </UiButton>
        </div>
        <p v-else-if="!documents.length" class="text-ink-muted">
          {{ t("documents.list.empty") }}
        </p>
        <ul v-else class="flex flex-col gap-3">
          <li
            v-for="doc in documents"
            :key="doc.id"
            class="flex flex-wrap items-center justify-between gap-3 rounded-card bg-surface px-5 py-4 forced-colors:border"
          >
            <div class="flex min-w-0 flex-col gap-1">
              <span class="font-medium break-words text-ink">{{ doc.title }}</span>
              <span class="text-sm text-ink-muted">{{ describe(doc) }}</span>
              <span
                class="text-sm"
                :class="doc.reading === 'failed' ? 'font-medium text-danger' : 'text-ink-muted'"
                :data-reading="doc.reading"
              >
                {{ readingText(doc) }}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <NuxtLinkLocale
                v-if="doc.reading === 'ready'"
                :to="`/documents/${doc.id}`"
                :class="buttonClasses({ variant: 'secondary', size: 'sm' })"
                :aria-label="t('documents.reading.openName', { name: doc.title })"
              >
                {{ t("documents.reading.open") }}
              </NuxtLinkLocale>
              <div v-if="confirming === doc.id" class="flex flex-wrap gap-2">
                <UiButton
                  :id="`confirmer-${doc.id}`"
                  size="sm"
                  :loading="deleting"
                  :aria-label="t('documents.list.confirmName', { name: doc.title })"
                  @click="remove(doc)"
                >
                  {{ t("documents.list.confirm") }}
                </UiButton>
                <UiButton
                  variant="secondary"
                  size="sm"
                  :aria-label="t('documents.list.keepName', { name: doc.title })"
                  @click="keep(doc.id)"
                >
                  {{ t("documents.list.keep") }}
                </UiButton>
              </div>
              <UiButton
                v-else
                :id="`supprimer-${doc.id}`"
                variant="secondary"
                size="sm"
                :aria-label="t('documents.list.deleteName', { name: doc.title })"
                @click="askDelete(doc.id)"
              >
                {{ t("documents.list.delete") }}
              </UiButton>
            </div>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>

<style scoped>
/* Barre de progression native, dans la couleur de l'action principale. */
.bar {
  width: 100%;
  height: 0.5rem;
  accent-color: var(--primary);
}
</style>
