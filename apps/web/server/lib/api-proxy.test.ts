import { describe, expect, it } from "vitest";
import { forwardedIpHeaders, proxyTarget } from "./api-proxy.ts";

const API = "http://127.0.0.1:3001";

describe("proxyTarget", () => {
  it("relaie le chemin et la requête sous le préfixe", () => {
    expect(proxyTarget(API, "/v1", "/v1/me")?.toString()).toBe("http://127.0.0.1:3001/v1/me");
    expect(
      proxyTarget(API, "/api/auth", "/api/auth/magic-link/verify?token=abc&callbackURL=%2Fespace")
        ?.href,
    ).toBe("http://127.0.0.1:3001/api/auth/magic-link/verify?token=abc&callbackURL=%2Fespace");
  });

  it("conserve un éventuel chemin de base de l'API", () => {
    expect(proxyTarget("http://api.internal/base/", "/v1", "/v1/me")?.href).toBe(
      "http://api.internal/base/v1/me",
    );
  });

  it.each([
    "/v1/../health",
    "/v1/./../api/auth/ok",
    "/v1x/me",
    "/v1%2F..%2Fhealth",
    "/v1/%2e%2e/health",
    "/v1/..%5chealth",
    "//evil.example/v1/me",
    "v1/me",
  ])("refuse un chemin qui sort du préfixe : %s", (path) => {
    expect(proxyTarget(API, "/v1", path)).toBeNull();
  });

  it("ne laisse pas une URL absolue changer d'hôte", () => {
    expect(proxyTarget(API, "/v1", "http://evil.example/v1/me")).toBeNull();
  });
});

describe("forwardedIpHeaders", () => {
  it("pose l'adresse de la socket", () => {
    expect(forwardedIpHeaders("203.0.113.7")).toEqual({ "x-forwarded-for": "203.0.113.7" });
  });

  it("ne pose rien si l'adresse est inconnue (appel interne du rendu serveur)", () => {
    expect(forwardedIpHeaders(undefined)).toEqual({});
  });
});
