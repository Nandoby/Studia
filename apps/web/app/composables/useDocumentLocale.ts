/**
 * Langue du document (3.1.1), hreflang et URL canonique (STU-014). Appelé par app.vue et
 * error.vue : la page d'erreur remplace app.vue et doit garder `lang` sur <html>.
 */
export function useDocumentLocale() {
  const head = useLocaleHead({ dir: true, lang: true, seo: true });
  useHead(() => ({
    htmlAttrs: { lang: head.value.htmlAttrs.lang, dir: head.value.htmlAttrs.dir },
    link: [...(head.value.link ?? [])],
    meta: [...(head.value.meta ?? [])],
  }));
}
