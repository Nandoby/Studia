/**
 * Banc d'essai des modèles (STU-083).
 *
 *   pnpm --filter @studia/prompts eval -- --provider ollama:qwen3.5:9b [--provider …] [--only notes]
 *
 * Écrit dans evals/results/ (ignoré par git) un rapport Markdown avec, par fournisseur, le taux de
 * contrôles réussis et le temps moyen, puis chaque réponse avec une grille de notation à remplir.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { CASES, type EvalCase } from "./cases.ts";
import { runCheck, type CheckResult } from "./checks.ts";
import { systemPromptFor, userMessageFor } from "./prompts.ts";
import { providerFrom, type Provider } from "./providers.ts";

interface Row {
  provider: string;
  case: EvalCase;
  text: string;
  ms: number;
  outputTokens?: number | undefined;
  results: CheckResult[];
  error?: string;
}

function args() {
  const argv = process.argv.slice(2);
  const providers: string[] = [];
  let only: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--provider") providers.push(argv[++i] ?? "");
    else if (argv[i] === "--only") only = argv[++i];
  }
  if (providers.length === 0) providers.push("ollama:qwen3.5:9b");
  return { providers, only };
}

async function runCase(provider: Provider, c: EvalCase): Promise<Row> {
  try {
    const out = await provider.complete(
      systemPromptFor(c.kind),
      userMessageFor(c.kind, c.input),
      c.json,
    );
    return {
      provider: provider.label,
      case: c,
      text: out.text,
      ms: out.ms,
      outputTokens: out.outputTokens,
      results: c.checks.map((check) => runCheck(check, out.text)),
    };
  } catch (err) {
    return { provider: provider.label, case: c, text: "", ms: 0, results: [], error: String(err) };
  }
}

const passed = (r: Row) => !r.error && r.results.every((x) => x.ok);

function report(rows: Row[]): string {
  const lines = [
    "# Banc d'essai des modèles (STU-083)",
    "",
    `Exécuté le ${new Date().toISOString()}.`,
    "",
  ];
  lines.push(
    "| Fournisseur | Cas réussis | Contrôles réussis | Temps moyen | Jetons/s |",
    "|---|---|---|---|---|",
  );
  for (const label of [...new Set(rows.map((r) => r.provider))]) {
    const mine = rows.filter((r) => r.provider === label);
    const checks = mine.flatMap((r) => r.results);
    // Les cas en erreur (0 ms) ne faussent pas les temps.
    const answered = mine.filter((r) => !r.error);
    const ms = answered.reduce((s, r) => s + r.ms, 0) / Math.max(answered.length, 1);
    const tokens = answered.reduce((s, r) => s + (r.outputTokens ?? 0), 0);
    const seconds = answered.reduce((s, r) => s + r.ms, 0) / 1000;
    lines.push(
      `| ${label} | ${mine.filter(passed).length}/${mine.length} | ${checks.filter((c) => c.ok).length}/${checks.length} | ${(ms / 1000).toFixed(1)} s | ${tokens ? (tokens / seconds).toFixed(0) : "?"} |`,
    );
  }
  lines.push(
    "",
    "## Détail",
    "",
    "Grille : exactitude, clarté pour un élève, pédagogie (méthode plutôt que réponse), de 1 à 5.",
    "",
  );
  for (const r of rows) {
    lines.push(`### ${r.case.id} · ${r.provider}`, "");
    lines.push(`- Tâche : ${r.case.kind} (${r.case.level}) · ${(r.ms / 1000).toFixed(1)} s`);
    if (r.error) lines.push(`- **Erreur** : ${r.error}`);
    for (const x of r.results)
      lines.push(`- ${x.ok ? "✅" : "❌"} ${x.check}${x.detail ? ` : ${x.detail}` : ""}`);
    lines.push(
      "- Note : exactitude __/5 · clarté __/5 · pédagogie __/5",
      "",
      "```",
      r.text.trim(),
      "```",
      "",
    );
  }
  return lines.join("\n");
}

const { providers, only } = args();
const cases = CASES.filter((c) => !only || c.kind === only || c.id === only);
const rows: Row[] = [];
for (const spec of providers) {
  const provider = providerFrom(spec);
  for (const c of cases) {
    const row = await runCase(provider, c);
    rows.push(row);
    console.log(
      `${passed(row) ? "✅" : "❌"} ${provider.label} ${c.id} (${(row.ms / 1000).toFixed(1)} s)`,
    );
  }
}

const dir = new URL("./results/", import.meta.url);
mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
const file = new URL(`report-${stamp}.md`, dir);
writeFileSync(file, report(rows));
console.log(`\nRapport : ${file.pathname}`);
