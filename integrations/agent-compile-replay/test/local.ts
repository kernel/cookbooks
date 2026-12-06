// Offline test of the shared step code, the compiled replay and drift detection,
// using a local Chrome and a fixture board (no Kernel or Anthropic keys needed).
// Usage: CHROME_PATH=/path/to/chrome npx tsx test/local.ts
import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { compile } from "../src/compile.js";
import { simulateDrift } from "../src/replay.js";
import { loadHelpers, type Step } from "../src/helpers.js";

const url = pathToFileURL(resolve("test/fixture.html")).href;
const steps: Step[] = [
  { op: "goto", url },
  { op: "click", role: "button", name: "Filters" },
  { op: "click", role: "button", name: "Alice JohnsonAlice Johnson" },
  { op: "press", key: "Escape" },
  { op: "drag", source: "Fix login authentication bug", target: "Done" },
  { op: "drag", source: "Fix mobile responsive issues", target: "Done" },
];

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ["--no-sandbox"] });
const run = async (code: string) => {
  const page = await browser.newPage();
  const fn = new Function("page", `return (async () => {${code}})()`);
  const r = await fn(page);
  await page.close();
  return r;
};
let failures = 0;
const expect = (name: string, cond: boolean, detail: unknown) => {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}`, cond ? "" : JSON.stringify(detail));
  if (!cond) failures++;
};

// 1. Compiled replay completes the task and the ground-truth check passes.
const ok = await run(compile(steps));
expect("replay completes task", ok.ok === true && ok.check.alice.length === 2, ok);

// 2. A renamed column is caught as drift at the right step, not guessed.
const drift = await run(compile(simulateDrift(steps, "Done", "Completed")));
expect("renamed target -> drift", drift.ok === false && drift.drift?.at === 4 && /DRIFT missing/.test(drift.drift.reason), drift);

// 3. An ambiguous target is refused, not guessed (two cards tagged "Bug").
const amb = await run(compile([...steps.slice(0, 4), { op: "clickText", text: "Bug" }]));
expect("ambiguous target -> drift", amb.ok === false && /DRIFT ambiguous \(2 matches\)/.test(amb.drift?.reason ?? ""), amb);

// 3b. A target that exists but is hidden (closed menu) fails fast as drift.
const t0 = Date.now();
const hid = await run(compile([...steps.slice(0, 4), { op: "clickText", text: "Bob Smith" }]));
expect("hidden target -> fast drift", hid.ok === false && /DRIFT missing/.test(hid.drift?.reason ?? "") && Date.now() - t0 < 10000, hid);

// 4. Effect check: a drag that doesn't move the card is reported, not trusted.
const page = await browser.newPage();
const { runStep } = loadHelpers();
await runStep(page, { op: "goto", url });
await page.evaluate(() => document.addEventListener("pointerup", (e) => e.stopImmediatePropagation(), true));
let effectErr = "";
try { await runStep(page, { op: "drag", source: "Fix login authentication bug", target: "Done" }); } catch (e) { effectErr = (e as Error).message; }
expect("no-op drag -> EFFECT error", /EFFECT not applied/.test(effectErr), effectErr);
await page.close();

// 5. Incomplete run fails the end-state check.
const partial = await run(compile(steps.slice(0, 5)));
expect("partial run -> check fails", partial.ok === false && partial.check?.notDone.length === 1, partial);

await browser.close();
console.log(failures ? `${failures} failing` : "all passing");
process.exit(failures ? 1 : 0);
