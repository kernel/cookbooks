import "dotenv/config";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { runAgent } from "./agent.js";
import { runReplay } from "./replay.js";
import { compile } from "./compile.js";
import { TASK } from "./task.js";

// Same task, N runs each: live agent every time vs. compiled replay.
// Runs sequentially so the free plan's concurrency limit is never an issue.
const N = Number(process.argv[2] || 5);
const STEPS = `compiled/${TASK.id}.steps.json`;
if (!existsSync(STEPS)) throw new Error(`Run "npm run agent" first to create ${STEPS}`);
const code = compile(JSON.parse(readFileSync(STEPS, "utf8")));
const pin = Number(process.env.PRICE_IN_PER_MTOK || NaN);
const pout = Number(process.env.PRICE_OUT_PER_MTOK || NaN);

type Row = { ok: boolean; seconds: number; llmCalls: number; inputTokens: number; outputTokens: number };
const rows: Record<"agent" | "replay", Row[]> = { agent: [], replay: [] };

for (let i = 0; i < N; i++) {
  const a = await runAgent();
  rows.agent.push({ ok: a.ok, seconds: a.seconds, ...a.usage });
  console.log(`agent  ${i + 1}/${N}: ok=${a.ok} ${a.seconds.toFixed(1)}s calls=${a.usage.llmCalls}`);
  const r = await runReplay(code);
  rows.replay.push({ ok: r.ok, seconds: r.seconds, ...r.usage });
  console.log(`replay ${i + 1}/${N}: ok=${r.ok} ${r.seconds.toFixed(1)}s${r.drift ? " drift: " + r.drift.reason : ""}`);
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const line = (name: string, rs: Row[]) => {
  const ok = rs.filter((r) => r.ok).length;
  const inT = rs.reduce((a, r) => a + r.inputTokens, 0) / rs.length;
  const outT = rs.reduce((a, r) => a + r.outputTokens, 0) / rs.length;
  const cost = Number.isFinite(pin) && Number.isFinite(pout) ? `$${((inT * pin + outT * pout) / 1e6).toFixed(4)}` : "set PRICE_* in .env";
  return `| ${name} | ${ok}/${rs.length} | ${median(rs.map((r) => r.seconds)).toFixed(1)} s | ${(rs.reduce((a, r) => a + r.llmCalls, 0) / rs.length).toFixed(1)} | ${Math.round(inT)} / ${Math.round(outT)} | ${cost} |`;
};
const md = [
  `Task: ${TASK.id}, ${N} runs each, ${new Date().toISOString()}, model ${process.env.MODEL || "claude-sonnet-5-5"}`,
  "",
  "| Mode | Success | Median time | LLM calls/run | Tokens in / out per run | LLM cost/run |",
  "|---|---|---|---|---|---|",
  line("Live agent", rows.agent),
  line("Compiled replay", rows.replay),
].join("\n");
mkdirSync("runs", { recursive: true });
writeFileSync("runs/bench.md", md + "\n");
writeFileSync("runs/bench.json", JSON.stringify(rows, null, 2));
console.log("\n" + md);
