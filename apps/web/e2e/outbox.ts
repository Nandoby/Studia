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

/** Dernier lien magique envoyé à `email`, comme l'élève le trouverait dans sa boîte. */
export async function magicLinkFor(email: string): Promise<string> {
  let url: string | undefined;
  await expect
    .poll(
      async () => {
        url = (await entries()).findLast((e) => e.kind === "magic_link" && e.to === email)?.url;
        return url;
      },
      { message: `lien magique pour ${email}` },
    )
    .toBeTruthy();
  return url as string;
}
