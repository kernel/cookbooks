import { kernel, openSession, closeSession } from "./kernel.js";
import type { Step } from "./helpers.js";
import type { CheckResult } from "./task.js";

export type ReplayResult = {
  mode: "replay";
  ok: boolean;
  seconds: number;
  usage: { llmCalls: 0; inputTokens: 0; outputTokens: 0 };
  drift?: { at: number; step: Step; reason: string };
  check?: CheckResult;
  error?: string;
  replayUrl?: string;
};

export async function runReplay(code: string): Promise<ReplayResult> {
  const t0 = Date.now();
  const s = await openSession();
  if (s.liveViewUrl) console.log("live view:", s.liveViewUrl);
  let out: ReplayResult = { mode: "replay", ok: false, seconds: 0, usage: { llmCalls: 0, inputTokens: 0, outputTokens: 0 } };
  try {
    const res = await kernel().browsers.playwright.execute(s.id, { code, timeout_sec: 120 });
    if (!res.success) {
      out.error = res.error || res.stderr || "execute failed";
    } else {
      const r = res.result as { ok: boolean; drift?: ReplayResult["drift"]; check?: CheckResult };
      out = { ...out, ok: r.ok, drift: r.drift, check: r.check };
    }
  } finally {
    out.replayUrl = await closeSession(s);
  }
  out.seconds = (Date.now() - t0) / 1000;
  return out;
}

// For the demo only: simulate a UI change by renaming one target in the
// compiled steps (e.g. the site renames the "Done" column to "Completed").
// The replay must catch it as drift instead of clicking something wrong.
export function simulateDrift(steps: Step[], from: string, to: string): Step[] {
  return steps.map((s) => {
    if (s.op === "drag" && s.target === from) return { ...s, target: to };
    if (s.op === "click" && s.name === from) return { ...s, name: to };
    if (s.op === "clickText" && s.text === from) return { ...s, text: to };
    return s;
  });
}
