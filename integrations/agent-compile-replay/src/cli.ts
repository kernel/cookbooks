import "dotenv/config";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { runAgent } from "./agent.js";
import { compile, tidy } from "./compile.js";
import { runReplay, simulateDrift } from "./replay.js";
import type { Step } from "./helpers.js";
import { TASK } from "./task.js";

const STEPS = `compiled/${TASK.id}.steps.json`;
const CODE = `compiled/${TASK.id}.replay.js`;
mkdirSync("compiled", { recursive: true });
mkdirSync("runs", { recursive: true });

const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
const save = (name: string, data: unknown) => writeFileSync(`runs/${name}-${stamp()}.json`, JSON.stringify(data, null, 2));

function writeCompiled(steps: Step[]) {
  const clean = tidy(steps);
  writeFileSync(STEPS, JSON.stringify(clean, null, 2));
  writeFileSync(CODE, compile(clean));
  console.log(`compiled ${clean.length} steps -> ${CODE}`);
}

async function agent(hint?: string) {
  const r = await runAgent({ hint });
  save("agent", r);
  console.log(`agent: ok=${r.ok} ${r.seconds.toFixed(1)}s llmCalls=${r.usage.llmCalls} tokens in/out=${r.usage.inputTokens}/${r.usage.outputTokens} failedActions=${r.failedActions.length}`);
  if (r.replayUrl) console.log("recording:", r.replayUrl);
  if (r.ok) writeCompiled(r.steps);
  else console.log("not compiling: end-state check failed", JSON.stringify(r.check.notDone));
  return r;
}

async function replay(driftFlag?: string) {
  if (!existsSync(STEPS)) throw new Error(`No compiled steps. Run "npm run agent" first.`);
  let steps: Step[] = JSON.parse(readFileSync(STEPS, "utf8"));
  if (driftFlag) {
    const [from, to] = driftFlag.split("=>");
    steps = simulateDrift(steps, from, to);
    console.log(`(simulated UI change: "${from}" -> "${to}")`);
  }
  const r = await runReplay(compile(steps));
  save("replay", r);
  console.log(`replay: ok=${r.ok} ${r.seconds.toFixed(1)}s llmCalls=0${r.drift ? ` DRIFT at step ${r.drift.at}: ${r.drift.reason}` : ""}${r.error ? ` error=${r.error}` : ""}`);
  if (r.replayUrl) console.log("recording:", r.replayUrl);
  return r;
}

// Self-healing: replay first; on drift or failure, fall back to the agent
// (telling it what broke), and recompile from the new successful run.
async function run(driftFlag?: string) {
  const r = await replay(driftFlag);
  if (r.ok) return;
  const why = r.drift ? `step ${r.drift.at} (${JSON.stringify(r.drift.step)}) failed: ${r.drift.reason}` : r.error || "end-state check failed";
  console.log(`falling back to agent because ${why}`);
  await agent(`A saved automation for this task just failed: ${why}. The page may have changed.`);
}

const [cmd, ...args] = process.argv.slice(2);
const driftArg = args.find((a) => a.startsWith("--drift="))?.slice("--drift=".length);
const main = { agent: () => agent(), compile: async () => {
  const last = args[0];
  if (!last) throw new Error("usage: npm run compile -- runs/agent-<stamp>.json");
  writeCompiled(JSON.parse(readFileSync(last, "utf8")).steps);
}, replay: () => replay(driftArg), run: () => run(driftArg) }[cmd as "agent" | "compile" | "replay" | "run"];
if (!main) {
  console.log("usage: npm run agent | npm run replay [-- --drift=Done=>Completed] | npm run run | npm run compile -- <agent-run.json>");
  process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
