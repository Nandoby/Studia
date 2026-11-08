import { describe, expect, it } from "vitest";
import { HealthResponse } from "@studia/schemas";
import { createApp } from "./app.ts";

describe("GET /health", () => {
  it("répond 200 avec un corps conforme au contrat", async () => {
    const res = await createApp().request("/health");
    expect(res.status).toBe(200);
    const body = HealthResponse.parse(await res.json());
    expect(body.service).toBe("api");
  });

  it("répond 404 sur une route inconnue", async () => {
    const res = await createApp().request("/nope");
    expect(res.status).toBe(404);
  });
});
