import { serve } from "@hono/node-server";
import { loadConfig } from "./config.ts";
import { createApp } from "./app.ts";

const { port } = loadConfig();

serve({ fetch: createApp().fetch, port }, (info) => {
  console.log(`API Studia prête sur http://localhost:${info.port}`);
});
