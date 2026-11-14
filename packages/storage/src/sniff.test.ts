import { describe, expect, it } from "vitest";
import { sniffMime } from "./sniff.ts";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p)));

describe("sniffMime", () => {
  it("reconnaît les types acceptés à leurs premiers octets", () => {
    expect(sniffMime(bytes([0xff, 0xd8, 0xff, 0xe0], "JFIF"))).toBe("image/jpeg");
    expect(sniffMime(bytes([0x89], "PNG\r\n", [0x1a, 0x0a], "IHDR"))).toBe("image/png");
    expect(sniffMime(bytes("RIFF", [1, 2, 3, 4], "WEBPVP8 "))).toBe("image/webp");
    expect(sniffMime(bytes("%PDF-1.7\n"))).toBe("application/pdf");
  });

  it("accepte un PDF précédé de quelques octets parasites", () => {
    expect(sniffMime(bytes([0xef, 0xbb, 0xbf], "\n%PDF-1.4"))).toBe("application/pdf");
  });

  it("ne se fie ni au nom ni au contenu texte : un autre fichier est refusé", () => {
    expect(sniffMime(bytes("MZ", [0x90, 0x00]))).toBeNull(); // exécutable Windows
    expect(sniffMime(bytes("PK", [3, 4]))).toBeNull(); // archive zip
    expect(sniffMime(bytes("<html><script>"))).toBeNull();
    expect(sniffMime(bytes("RIFF", [1, 2, 3, 4], "WAVEfmt "))).toBeNull();
    expect(sniffMime(new Uint8Array())).toBeNull();
  });

  it("ne prend pas pour un PDF un fichier qui en cite l'en-tête plus loin", () => {
    expect(sniffMime(bytes("<html>", "%PDF-1.7"))).toBeNull();
    expect(sniffMime(bytes("x".repeat(2000), "%PDF-1.7"))).toBeNull();
  });
});
