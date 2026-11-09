import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createConsoleMailer, createMailer } from "./mailer.ts";

describe("mailer", () => {
  it("affiche le lien en développement", async () => {
    const log = vi.fn();
    await createConsoleMailer(log).sendMagicLink({ to: "a@example.test", url: "http://x/l" });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("http://x/l"));
  });

  it("refuse de démarrer en production sans fournisseur d'email", () => {
    expect(() => createMailer({ env: "production", mailOutboxFile: null })).toThrow(
      /Aucun fournisseur d'email/,
    );
  });

  it("écrit les emails dans la boîte d'envoi de test, une ligne JSON par message", async () => {
    const dir = await mkdtemp(join(tmpdir(), "studia-outbox-"));
    const file = join(dir, "outbox.jsonl");
    const mailer = createMailer({ env: "test", mailOutboxFile: file });

    await mailer.sendMagicLink({ to: "a@example.test", url: "http://x/l1" });
    await mailer.sendMagicLink({ to: "b@example.test", url: "http://x/l2" });

    const lines = (await readFile(file, "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines).toEqual([
      { kind: "magic_link", to: "a@example.test", url: "http://x/l1" },
      { kind: "magic_link", to: "b@example.test", url: "http://x/l2" },
    ]);
    await rm(dir, { recursive: true });
  });
});
