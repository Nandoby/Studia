import { describe, expect, it } from "vitest";
import {
  checkFile,
  formatBytes,
  MAX_FILES_QUEUED,
  percentOf,
  takeFiles,
  UPLOAD_ACCEPT,
  uploadErrorOf,
} from "./upload.ts";

const MIB = 1024 * 1024;

describe("checkFile : contrôle avant l'envoi", () => {
  it("accepte une image et un PDF dans les limites", () => {
    expect(checkFile({ name: "cours.png", type: "image/png", size: 3 * MIB })).toEqual({
      ok: true,
      mime: "image/png",
    });
    expect(checkFile({ name: "cours.pdf", type: "application/pdf", size: 90 * MIB })).toEqual({
      ok: true,
      mime: "application/pdf",
    });
  });

  it("refuse un type qui n'est pas accepté", () => {
    expect(checkFile({ name: "dessin.svg", type: "image/svg+xml", size: 10 })).toEqual({
      ok: false,
      error: "unsupported_type",
    });
    expect(checkFile({ name: "notes.docx", type: "", size: 10 })).toEqual({
      ok: false,
      error: "unsupported_type",
    });
  });

  it("applique la taille maximale de chaque type", () => {
    expect(checkFile({ name: "photo.jpg", type: "image/jpeg", size: 20 * MIB })).toMatchObject({
      ok: true,
    });
    expect(checkFile({ name: "photo.jpg", type: "image/jpeg", size: 20 * MIB + 1 })).toEqual({
      ok: false,
      error: "too_large",
    });
    expect(checkFile({ name: "gros.pdf", type: "application/pdf", size: 100 * MIB + 1 })).toEqual({
      ok: false,
      error: "too_large",
    });
  });

  it("refuse un fichier vide", () => {
    expect(checkFile({ name: "vide.pdf", type: "application/pdf", size: 0 })).toEqual({
      ok: false,
      error: "empty",
    });
  });

  it("devine le type d'après l'extension quand l'appareil ne l'annonce pas", () => {
    expect(checkFile({ name: "Photo.JPG", type: "", size: 10 })).toEqual({
      ok: true,
      mime: "image/jpeg",
    });
    expect(checkFile({ name: "cours.final.pdf", type: "", size: 10 })).toEqual({
      ok: true,
      mime: "application/pdf",
    });
  });

  it("ne se fie pas à l'extension quand le type annoncé est refusé", () => {
    expect(checkFile({ name: "page.pdf", type: "text/html", size: 10 })).toEqual({
      ok: false,
      error: "unsupported_type",
    });
  });
});

describe("uploadErrorOf : message à montrer pour un refus de l'API", () => {
  it("reprend les codes connus", () => {
    for (const code of [
      "too_large",
      "unsupported_type",
      "rate_limited",
      "too_many_pending",
      "storage_unavailable",
    ] as const) {
      expect(uploadErrorOf(code)).toBe(code);
    }
  });

  it("ramène tout le reste à un message général", () => {
    expect(uploadErrorOf("file_missing")).toBe("generic");
    expect(uploadErrorOf("invalid_input")).toBe("generic");
    expect(uploadErrorOf(undefined)).toBe("generic");
    // Jamais une clé de traduction choisie par la réponse.
    expect(uploadErrorOf("__proto__")).toBe("generic");
  });
});

describe("takeFiles : nombre de fichiers en file", () => {
  it("garde les premiers fichiers et signale le surplus", () => {
    const files = Array.from({ length: MAX_FILES_QUEUED + 3 }, (_, i) => i);
    expect(takeFiles(files)).toEqual({ kept: files.slice(0, MAX_FILES_QUEUED), dropped: 3 });
    expect(takeFiles([1, 2])).toEqual({ kept: [1, 2], dropped: 0 });
  });

  it("tient compte des fichiers déjà en file", () => {
    expect(takeFiles([1, 2, 3], MAX_FILES_QUEUED - 1)).toEqual({ kept: [1], dropped: 2 });
    expect(takeFiles([1, 2], MAX_FILES_QUEUED + 5)).toEqual({ kept: [], dropped: 2 });
  });
});

describe("affichage", () => {
  it("borne la progression entre 0 et 100", () => {
    expect(percentOf(0, 200)).toBe(0);
    expect(percentOf(50, 200)).toBe(25);
    expect(percentOf(300, 200)).toBe(100);
    expect(percentOf(10, 0)).toBe(0);
  });

  it("écrit une taille dans la langue de l'élève", () => {
    // En français, Intl sépare le nombre de l'unité par une espace fine insécable.
    expect(formatBytes(20 * MIB, "fr")).toBe("20\u202fMo");
    expect(formatBytes(20 * MIB, "en")).toBe("20 MB");
    expect(formatBytes(1.5 * MIB, "fr")).toBe("1,5\u202fMo");
    expect(formatBytes(300 * 1024, "fr")).toBe("300\u202fko");
    expect(formatBytes(12, "fr")).toBe("1\u202fko");
  });

  it("propose au sélecteur de fichiers les seuls types acceptés", () => {
    expect(UPLOAD_ACCEPT).toBe("image/jpeg,image/png,image/webp,application/pdf");
  });
});
