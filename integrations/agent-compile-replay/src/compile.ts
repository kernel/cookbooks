import { HELPERS_SOURCE, type Step } from "./helpers.js";
import { TASK } from "./task.js";

// Turns a successful agent run into one self-contained Playwright script.
// It runs inside Kernel's browser VM via browsers.playwright.execute,
// makes zero LLM calls, stops at the first drifted step, and verifies the
// end state with the same ground-truth check the agent run used.
export function compile(steps: Step[]): string {
  return `
${HELPERS_SOURCE}
const __steps = ${JSON.stringify(steps, null, 2)};
const __log = [];
for (let i = 0; i < __steps.length; i++) {
  const t = Date.now();
  try {
    await runStep(page, __steps[i]);
    __log.push({ i, op: __steps[i].op, ms: Date.now() - t });
  } catch (e) {
    const reason = String(e && e.message || e);
    return { ok: false, drift: { at: i, step: __steps[i], reason }, log: __log };
  }
}
const __check = await (${TASK.checkSource})(page);
return { ok: __check.ok, check: __check, log: __log };
`;
}

// Drop consecutive duplicates the agent sometimes produces (e.g. two Escapes),
// so the replay is the shortest path the agent actually proved works.
export function tidy(steps: Step[]): Step[] {
  return steps.filter((s, i) => i === 0 || JSON.stringify(s) !== JSON.stringify(steps[i - 1]) || s.op === "drag");
}
