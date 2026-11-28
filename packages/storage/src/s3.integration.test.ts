import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { createS3Store, type S3Store } from "./s3.ts";

try {
  process.loadEnvFile(new URL("../../../.env", import.meta.url));
} catch {
  // Pas de .env : on s'appuie sur l'environnement (CI).
}
const { S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
const configured = Boolean(S3_ENDPOINT && S3_BUCKET && S3_ACCESS_KEY_ID && S3_SECRET_ACCESS_KEY);

/** Contre le service S3 local (`pnpm db:up`) : on vérifie la vraie signature, pas un faux. */
describe.skipIf(!configured)("stockage S3 (STU-016)", () => {
  let store: S3Store;
  const key = () => `tests/${randomUUID()}/${randomUUID()}`;
  const pdf = new TextEncoder().encode("%PDF-1.7\n" + "x".repeat(5000));

  /** Envoi tel que le ferait le navigateur : PUT direct sur l'URL signée. */
  const upload = (url: string, headers: Record<string, string>, body: Uint8Array) =>
    fetch(url, { method: "PUT", headers, body });

  beforeAll(async () => {
    store = createS3Store({
      endpoint: S3_ENDPOINT as string,
      bucket: S3_BUCKET as string,
      region: S3_REGION ?? "us-east-1",
      accessKeyId: S3_ACCESS_KEY_ID as string,
      secretAccessKey: S3_SECRET_ACCESS_KEY as string,
    });
    await store.ensureBucket();
    await store.ensureBucket(); // sans erreur s'il existe déjà
  });

  it("accepte l'envoi annoncé, puis lit la taille et le début du fichier", async () => {
    const k = key();
    const signed = await store.presignPut(k, {
      mime: "application/pdf",
      bytes: pdf.byteLength,
      expiresS: 60,
    });
    expect((await upload(signed.url, signed.headers, pdf)).ok).toBe(true);

    expect(await store.head(k)).toEqual({ bytes: pdf.byteLength });
    const start = await store.readStart(k, 8);
    expect(new TextDecoder().decode(start)).toBe("%PDF-1.7");
    await store.delete(k);
  });

  it("lit le fichier entier, et refuse celui qui dépasse la limite demandée", async () => {
    const k = key();
    const signed = await store.presignPut(k, {
      mime: "application/pdf",
      bytes: pdf.byteLength,
      expiresS: 60,
    });
    await upload(signed.url, signed.headers, pdf);

    const whole = await store.read(k, pdf.byteLength);
    expect(Buffer.from(whole).equals(Buffer.from(pdf))).toBe(true);
    await expect(store.read(k, pdf.byteLength - 1)).rejects.toMatchObject({ status: 413 });
    await store.delete(k);
    await expect(store.read(k, 10)).rejects.toMatchObject({ status: 404 });
  });

  it("refuse un envoi d'une autre taille ou d'un autre type que ceux signés", async () => {
    const k = key();
    const signed = await store.presignPut(k, { mime: "application/pdf", bytes: 100, expiresS: 60 });
    expect((await upload(signed.url, signed.headers, pdf)).status).toBe(403);
    const other = await store.presignPut(k, {
      mime: "application/pdf",
      bytes: pdf.byteLength,
      expiresS: 60,
    });
    expect((await upload(other.url, { "content-type": "text/html" }, pdf)).status).toBe(403);
    expect(await store.head(k)).toBeNull();
  });

  it("refuse une URL modifiée et une lecture sans signature", async () => {
    const k = key();
    const signed = await store.presignPut(k, {
      mime: "application/pdf",
      bytes: pdf.byteLength,
      expiresS: 60,
    });
    const elsewhere = signed.url.replace(k, key());
    expect((await upload(elsewhere, signed.headers, pdf)).status).toBe(403);
    expect((await upload(signed.url, signed.headers, pdf)).ok).toBe(true);
    // L'URL d'envoi ne permet pas de lire, et rien n'est lisible sans signature.
    expect((await fetch(signed.url)).status).toBe(403);
    expect((await fetch(signed.url.split("?")[0] as string)).status).toBe(403);
    await store.delete(k);
  });

  it("remplace un objet par une version écrite par le serveur (STU-094)", async () => {
    const k = key();
    const signed = await store.presignPut(k, {
      mime: "application/pdf",
      bytes: pdf.byteLength,
      expiresS: 60,
    });
    await upload(signed.url, signed.headers, pdf);

    const cleaned = new TextEncoder().encode("version nettoyée");
    await store.write(k, cleaned, { mime: "image/jpeg" });
    expect(await store.head(k)).toEqual({ bytes: cleaned.byteLength });
    expect(new TextDecoder().decode(await store.read(k, 100))).toBe("version nettoyée");
    await store.delete(k);
  });

  it("copie puis supprime, sans erreur pour un objet absent", async () => {
    const from = key();
    const to = key();
    const signed = await store.presignPut(from, {
      mime: "application/pdf",
      bytes: pdf.byteLength,
      expiresS: 60,
    });
    await upload(signed.url, signed.headers, pdf);

    await store.copy(from, to);
    await store.delete(from);
    expect(await store.head(from)).toBeNull();
    expect(await store.head(to)).toEqual({ bytes: pdf.byteLength });
    await store.delete(to);
    await store.delete(to);
    expect(await store.head(to)).toBeNull();
    await expect(store.copy(from, to)).rejects.toThrow(/copy/);
  });
});
