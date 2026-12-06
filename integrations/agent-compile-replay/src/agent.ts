import "dotenv/config";
import Anthropic from "@anthropic-ai/sdk";
import { chromium } from "playwright-core";
import { loadHelpers, type Step } from "./helpers.js";
import { openSession, closeSession } from "./kernel.js";
import { TASK, type CheckResult } from "./task.js";

const MODEL = process.env.MODEL || "claude-sonnet-5-5";
const MAX_TURNS = 40;

export type Usage = { llmCalls: number; inputTokens: number; outputTokens: number };
export type AgentResult = {
  mode: "agent";
  ok: boolean;
  seconds: number;
  steps: Step[]; // successful actions only, in order: this is what gets compiled
  usage: Usage;
  check: CheckResult;
  failedActions: { step: Step; error: string }[];
  replayUrl?: string;
};

const tools: Anthropic.Tool[] = [
  { name: "snapshot", description: "Return the page's accessibility tree (roles and accessible names) and URL. Call this to see the page.", input_schema: { type: "object", properties: {} } },
  { name: "goto", description: "Navigate to a URL.", input_schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] } },
  { name: "click", description: "Click the single element with this ARIA role and exact accessible name, as shown in the snapshot.", input_schema: { type: "object", properties: { role: { type: "string" }, name: { type: "string" } }, required: ["role", "name"] } },
  { name: "clickText", description: "Click the single element whose visible text exactly equals this text. Use when an element has no useful role/name.", input_schema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } },
  { name: "fill", description: "Type text into the single input with this role and exact accessible name.", input_schema: { type: "object", properties: { role: { type: "string" }, name: { type: "string" }, text: { type: "string" } }, required: ["role", "name", "text"] } },
  { name: "press", description: "Press a keyboard key, e.g. Escape or Enter.", input_schema: { type: "object", properties: { key: { type: "string" } }, required: ["key"] } },
  { name: "drag", description: "Drag the item whose exact visible text is `source` (e.g. a card title) onto the area under the element whose exact visible text is `target` (e.g. a column heading). Fails if the item did not actually move there.", input_schema: { type: "object", properties: { source: { type: "string" }, target: { type: "string" } }, required: ["source", "target"] } },
  { name: "done", description: "Call when the task is complete and verified.", input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } },
];

export async function runAgent(opts: { hint?: string } = {}): Promise<AgentResult> {
  const anthropic = new Anthropic();
  const { runStep, snapshot } = loadHelpers();
  const t0 = Date.now();
  const session = await openSession();
  if (session.liveViewUrl) console.log("live view:", session.liveViewUrl);
  const browser = await chromium.connectOverCDP(session.cdpWsUrl);
  const page = browser.contexts()[0]?.pages()[0] ?? (await browser.contexts()[0].newPage());

  const steps: Step[] = [];
  const failedActions: AgentResult["failedActions"] = [];
  const usage: Usage = { llmCalls: 0, inputTokens: 0, outputTokens: 0 };
  let check: CheckResult = { ok: false, alice: [], notDone: [] };
  let replayUrl: string | undefined;

  try {
    const first: Step = { op: "goto", url: TASK.startUrl };
    await runStep(page, first);
    steps.push(first);

    const messages: Anthropic.MessageParam[] = [
      { role: "user", content: `${TASK.instruction}${opts.hint ? `\n\nNote: ${opts.hint}` : ""}\n\nYou are on ${TASK.startUrl}. Start with snapshot.` },
    ];

    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const res = await anthropic.messages.create({
        model: MODEL,
        max_tokens: 1024,
        system: "You operate a web browser through tools. Use exact role/name or text values from the latest snapshot. Take one action at a time and re-snapshot after actions that change the page.",
        tools,
        messages,
      });
      usage.llmCalls++;
      usage.inputTokens += res.usage.input_tokens;
      usage.outputTokens += res.usage.output_tokens;
      messages.push({ role: "assistant", content: res.content });

      const calls = res.content.filter((c): c is Anthropic.ToolUseBlock => c.type === "tool_use");
      if (calls.length === 0) break;

      const results: Anthropic.ToolResultBlockParam[] = [];
      let finished = false;
      for (const call of calls) {
        const input = call.input as Record<string, string>;
        let out = "ok";
        try {
          if (call.name === "snapshot") out = await snapshot(page);
          else if (call.name === "done") finished = true;
          else {
            const step = { op: call.name, ...input } as Step;
            await runStep(page, step);
            steps.push(step); // record only actions that succeeded (and, for drags, had their effect)
          }
        } catch (e) {
          out = `ERROR: ${(e as Error).message}`;
          if (call.name !== "snapshot" && call.name !== "done") failedActions.push({ step: { op: call.name, ...input } as Step, error: out });
        }
        results.push({ type: "tool_result", tool_use_id: call.id, content: out });
      }
      messages.push({ role: "user", content: results });
      if (finished) break;
    }

    check = await (new Function(`return (${TASK.checkSource})`)())(page);
  } finally {
    await browser.close().catch(() => {});
    replayUrl = await closeSession(session);
  }

  return { mode: "agent", ok: check.ok, seconds: (Date.now() - t0) / 1000, steps, usage, check, failedActions, replayUrl };
}
