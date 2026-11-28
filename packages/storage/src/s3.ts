import { AwsClient, AwsV4Signer } from "aws4fetch";
import { StorageError, type ObjectStore } from "./store.ts";

export interface S3Config {
  /** Origine du service, sans le bucket : adressage par chemin (`<endpoint>/<bucket>/<clé>`). */
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface S3Store extends ObjectStore {
  /** Développement et tests : crée le bucket s'il manque. En production, il est provisionné. */
  ensureBucket(): Promise<void>;
}

const TIMEOUT_MS = 15_000;

export function createS3Store(config: S3Config): S3Store {
  const credentials = {
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: config.region,
  };
  const client = new AwsClient({ ...credentials, retries: 2 });
  const bucketUrl = `${config.endpoint.replace(/\/+$/, "")}/${encodeURIComponent(config.bucket)}`;
  const path = (key: string) => key.split("/").map(encodeURIComponent).join("/");
  const urlOf = (key: string) => `${bucketUrl}/${path(key)}`;

  const call = (url: string, init: RequestInit) =>
    client.fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });

  return {
    async presignPut(key, { mime, bytes, expiresS }) {
      const url = new URL(urlOf(key));
      url.searchParams.set("X-Amz-Expires", String(expiresS));
      // Type et taille entrent dans la signature (allHeaders) : le navigateur ne peut pas
      // envoyer autre chose que ce qui a été annoncé et contrôlé par l'API.
      const signed = await new AwsV4Signer({
        ...credentials,
        method: "PUT",
        url: url.toString(),
        headers: { "content-type": mime, "content-length": String(bytes) },
        signQuery: true,
        allHeaders: true,
      }).sign();
      // Content-Length est posé par le navigateur lui-même, à partir du fichier.
      return { url: signed.url.toString(), headers: { "content-type": mime } };
    },

    async head(key) {
      const res = await call(urlOf(key), { method: "HEAD" });
      if (res.status === 404) return null;
      if (!res.ok) throw new StorageError("head", res.status);
      return { bytes: Number(res.headers.get("content-length") ?? 0) };
    },

    async readStart(key, length) {
      const res = await call(urlOf(key), { headers: { range: `bytes=0-${length - 1}` } });
      if (!res.ok) throw new StorageError("read", res.status);
      // Un service qui ignorerait `Range` renverrait tout le fichier : on ne garde que le début.
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (reader && total < length) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.byteLength;
      }
      await reader?.cancel().catch(() => undefined);
      return Buffer.concat(chunks).subarray(0, length);
    },

    async read(key, maxBytes) {
      const res = await call(urlOf(key), {});
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        throw new StorageError("read", res.status);
      }
      if (Number(res.headers.get("content-length") ?? 0) > maxBytes) {
        await res.body?.cancel().catch(() => undefined);
        throw new StorageError("read", 413);
      }
      const reader = res.body?.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = (await reader?.read()) ?? { done: true, value: undefined };
        if (done || !value) break;
        total += value.byteLength;
        // La limite est tenue pendant la lecture : la taille annoncée ne fait pas foi.
        if (total > maxBytes) {
          await reader?.cancel().catch(() => undefined);
          throw new StorageError("read", 413);
        }
        chunks.push(value);
      }
      return Buffer.concat(chunks);
    },

    async write(key, content, { mime }) {
      const res = await call(urlOf(key), {
        method: "PUT",
        headers: { "content-type": mime },
        body: content,
      });
      await res.body?.cancel().catch(() => undefined);
      if (!res.ok) throw new StorageError("write", res.status);
    },

    async copy(from, to) {
      const res = await call(urlOf(to), {
        method: "PUT",
        headers: { "x-amz-copy-source": `/${encodeURIComponent(config.bucket)}/${path(from)}` },
      });
      // S3 peut répondre 200 avec une erreur dans le corps pour une copie.
      const body = await res.text();
      if (!res.ok || body.includes("<Error>")) throw new StorageError("copy", res.status);
    },

    async delete(key) {
      const res = await call(urlOf(key), { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new StorageError("delete", res.status);
    },

    async ensureBucket() {
      const res = await call(bucketUrl, { method: "PUT" });
      await res.text();
      // 409 : le bucket existe déjà.
      if (!res.ok && res.status !== 409) throw new StorageError("bucket", res.status);
    },
  };
}
