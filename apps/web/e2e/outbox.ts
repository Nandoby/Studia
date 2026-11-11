import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { OUTBOX_FILE } from "./paths.ts";

interface OutboxEntry {
  kind: string;
  to: string;
  url: string;
}

async function entries(): Promise<OutboxEntry[]> {
  const text = await readFile(OUTBOX_FILE, "utf8").catch(() => "");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as OutboxEntry);
}

async function lastLink(kind: string, email: string): Promise<string> {
  let url: string | undefined;
  await expect
    .poll(
      async () => {
        url = (await entries()).findLast((e) => e.kind === kind && e.to === email)?.url;
        return url;
      },
      { message: `${kind} pour ${email}` },
    )
    .toBeTruthy();
  return url as string;
}

/** Dernier lien magique envoyé à `email`, comme l'élève le trouverait dans sa boîte. */
export function magicLinkFor(email: string): Promise<string> {
  return lastLink("magic_link", email);
}

/** Dernier lien de consentement envoyé au parent `email` (STU-064). */
export function guardianLinkFor(email: string): Promise<string> {
  return lastLink("guardian_consent", email);
}

/** Lien de retrait reçu par le parent `email` dans la confirmation de son accord (STU-062). */
export function revokeLinkFor(email: string): Promise<string> {
  return lastLink("guardian_consent_granted", email);
}
