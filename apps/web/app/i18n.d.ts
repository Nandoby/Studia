import type { MessageSchema } from "@studia/i18n";

// Clés de traduction typées : `t("home.titre")` (faute de frappe) est une erreur de typage.
declare module "vue-i18n" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  export interface DefineLocaleMessage extends MessageSchema {}
}

export {};
