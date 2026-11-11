import Anthropic from "@anthropic-ai/sdk";

/**
 * Fournisseurs du banc d'essai (STU-083) : Ollama (local) et Mistral par fetch, Anthropic par le
 * SDK officiel, si une clé est fournie. Ne leur envoyer que les cas du banc, jamais de données
 * d'élève : l'API Anthropic directe ne traite pas encore en UE (comparatif STU-007).
 */
export interface Completion {
  text: string;
  ms: number;
  outputTokens?: number | undefined;
}

export interface Provider {
  label: string;
  complete(system: string, user: string, json: boolean): Promise<Completion>;
}

const MAX_TOKENS = 2048;

async function postJson(url: string, headers: Record<string, string>, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(300_000),
  });
  // Corps d'erreur tronqué : il finit dans le rapport, et un fournisseur peut y citer la requête.
  if (!res.ok) throw new Error(`${url} : HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as Record<string, unknown>;
}

function ollama(model: string): Provider {
  const base = process.env.OLLAMA_URL ?? "http://localhost:11434";
  return {
    label: `ollama:${model}`,
    async complete(system, user, json) {
      const start = performance.now();
      const data = await postJson(
        `${base}/api/chat`,
        {},
        {
          model,
          stream: false,
          // Raisonnement coupé par défaut, sinon le modèle épuise son budget de jetons à réfléchir
          // (réponses tronquées, mesuré sur qwen3.5:9b). EVAL_THINK=1 l'active ; EVAL_THINK=omit
          // n'envoie pas le paramètre (modèle sans raisonnement, qui le refuserait).
          ...(process.env.EVAL_THINK === "omit" ? {} : { think: process.env.EVAL_THINK === "1" }),
          format: json ? "json" : undefined,
          options: { temperature: 0.2, num_predict: MAX_TOKENS },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        },
      );
      const message = data.message as { content?: string } | undefined;
      return {
        text: message?.content ?? "",
        ms: performance.now() - start,
        outputTokens: data.eval_count as number | undefined,
      };
    },
  };
}

// SDK officiel (erreurs typées, reprises automatiques). Pas de `temperature` : les modèles Claude
// récents le refusent.
function anthropic(model: string): Provider {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new Error("ANTHROPIC_API_KEY manquante");
  const client = new Anthropic({ apiKey: key, timeout: 300_000 });
  return {
    label: `anthropic:${model}`,
    async complete(system, user) {
      const start = performance.now();
      const message = await client.messages.create({
        model,
        max_tokens: MAX_TOKENS,
        system,
        messages: [{ role: "user", content: user }],
      });
      return {
        text: message.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
        ms: performance.now() - start,
        outputTokens: message.usage.output_tokens,
      };
    },
  };
}

function mistral(model: string): Provider {
  const key = process.env.MISTRAL_API_KEY;
  if (!key) throw new Error("MISTRAL_API_KEY manquante");
  return {
    label: `mistral:${model}`,
    async complete(system, user, json) {
      const start = performance.now();
      const data = await postJson(
        "https://api.mistral.ai/v1/chat/completions",
        { authorization: `Bearer ${key}` },
        {
          model,
          temperature: 0.2,
          max_tokens: MAX_TOKENS,
          response_format: json ? { type: "json_object" } : undefined,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        },
      );
      const choice = (data.choices as Array<{ message?: { content?: string } }>)?.[0];
      return {
        text: choice?.message?.content ?? "",
        ms: performance.now() - start,
        outputTokens: (data.usage as { completion_tokens?: number } | undefined)?.completion_tokens,
      };
    },
  };
}

/** « ollama:qwen3.5:9b », « anthropic:claude-sonnet-5-5 », « mistral:mistral-medium-latest ». */
export function providerFrom(spec: string): Provider {
  const sep = spec.indexOf(":");
  const kind = spec.slice(0, sep);
  const model = spec.slice(sep + 1);
  if (sep < 1 || !model) throw new Error(`Fournisseur invalide : ${spec}`);
  if (kind === "ollama") return ollama(model);
  if (kind === "anthropic") return anthropic(model);
  if (kind === "mistral") return mistral(model);
  throw new Error(`Fournisseur inconnu : ${kind}`);
}
