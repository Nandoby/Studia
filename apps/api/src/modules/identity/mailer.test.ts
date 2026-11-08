import { describe, expect, it, vi } from "vitest";
import { createConsoleMailer, createMailer } from "./mailer.ts";

describe("mailer", () => {
  it("affiche le lien en développement", async () => {
    const log = vi.fn();
    await createConsoleMailer(log).sendMagicLink({ to: "a@example.test", url: "http://x/l" });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("http://x/l"));
  });

  it("refuse de démarrer en production sans fournisseur d'email", () => {
    expect(() => createMailer({ env: "production" })).toThrow(/Aucun fournisseur d'email/);
  });
});
