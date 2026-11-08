import { Hono } from "hono";
import { HealthResponse } from "@studia/schemas";

export const API_VERSION = "0.0.0";

export function createApp() {
  const app = new Hono();

  app.get("/health", (c) => {
    const body = HealthResponse.parse({ status: "ok", service: "api", version: API_VERSION });
    return c.json(body);
  });

  return app;
}
