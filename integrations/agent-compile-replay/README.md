# Compile once, replay cheap: browser agents on Kernel

Kernel's [Playwright & Computer Use cookbook](https://www.kernel.sh/docs/browsers/playwright-computer-use-fallback) runs a live agent on every run: a model picks every action, every time. This project runs the agent **once**, compiles its successful run into a deterministic Playwright script, and replays that script inside the Kernel browser VM with `browsers.playwright.execute` and **zero LLM calls**. If the site changes, the replay stops and says exactly which step drifted, then falls back to the agent and recompiles.

Same task as the cookbook, so the numbers compare directly: on [MagniTasks](https://www.magnitasks.com), open Tasks, filter to Alice Johnson, move all of her cards to Done.

## How it works

```
agent run (Claude + Playwright over CDP)      compiled replay (no LLM)
  snapshot -> pick action -> run step   ──►   one script, run in Kernel's VM
  record only steps that succeeded             same step code, same checks
                                               stop at first drifted step
                         ▲                                  │
                         └──── drift: agent recovers, recompile ◄─┘
```

- **One step executor for both modes.** The code that runs the agent's actions is the exact code embedded in the replay, so a replay can't behave differently from the run it was compiled from.
- **No guessing.** Every target must match exactly one *visible* element. Zero or several matches is reported as drift, never a best-effort click.
- **Effects are checked, not assumed.** The cookbook notes `browser_drag` can report success while the card doesn't move. Here a drag uses stepped pointer movement (what dnd-kit's pointer sensor needs) and then verifies the card actually landed in the target column; otherwise it fails with `EFFECT not applied`.
- **Ground-truth success check.** Both modes end with the same in-page check: every card assigned to Alice is in Done. Nothing is compiled from a run that fails it.

## Run it

```bash
npm install
cp .env.example .env        # add KERNEL_API_KEY and ANTHROPIC_API_KEY

npm run agent               # live agent run; compiles compiled/*.replay.js on success
npm run replay              # replay with 0 LLM calls
npm run replay -- --drift="Done=>Completed"   # simulate the site renaming a column
npm run run -- --drift="Done=>Completed"      # replay, detect drift, agent recovers, recompile
npm run bench -- 5          # 5 agent runs vs 5 replays -> runs/bench.md
```

Set `KERNEL_RECORD=1` to record each session as an MP4 replay; the link is printed at the end of each run.

## Results

5 runs each on Kernel's free plan, Dec 5 2026, `claude-sonnet-5-5`, recording off, run sequentially from one laptop.

| Mode | Success | Median time | LLM calls/run | Tokens in / out per run |
|---|---|---|---|---|
| Live agent | 5/5 | 42.3 s | 8.2 (7 to 9) | 38,909 / 646 |
| Compiled replay | 5/5 | 7.2 s | 0 | 0 / 0 |

What this shows and doesn't: both modes succeeded every time on this task, so the win here is **~6x lower latency, zero model tokens, and identical steps every run** (the agent varied between 7 and 9 model calls). It doesn't show the replay is more reliable than the agent; a harder task would be needed for that. Times include creating and deleting the Kernel browser. Small sample.

**Drift recovery** (`npm run run -- --drift="Done=>Completed"`): the replay stopped at step 5 in 6.2 s with `DRIFT missing: visible text "Completed"` and made no guess; the agent took over (8 model calls, 46.6 s), completed the task, and the script was recompiled (6 steps).

## Tests (offline, no keys)

`npm run test:local` runs the compiled replay against a local board fixture with a dnd-kit-style pointer sensor (set `CHROME_PATH` to a Chrome binary). It checks that:

1. the replay completes the task and passes the end-state check;
2. a renamed target is reported as drift at the right step;
3. an ambiguous target (two matches) is refused;
4. a hidden target fails fast instead of waiting 30 s;
5. a drag that doesn't move the card raises `EFFECT not applied`;
6. a partial run fails the end-state check.

Writing these tests caught two real bugs: a leftover text selection made the second drag start a native text drag (cancelling pointer events), and hidden matches waited for Playwright's 30 s timeout.

## Limits

- Compiles only steps that succeeded, in order. If the agent took a detour that still succeeded, the detour is replayed too (consecutive duplicates are dropped).
- The drag effect check assumes column-style layouts (card and column heading share a left edge).
- The drift demo renames a target in the compiled steps to stand in for a real UI change.

## Files

| File | What it does |
|---|---|
| `src/helpers.ts` | Step executor shared by agent and replay |
| `src/agent.ts` | Claude tool loop over Playwright/CDP on a Kernel browser; records successful steps and token usage |
| `src/compile.ts` | Turns recorded steps into one self-contained replay script |
| `src/replay.ts` | Runs the script with `kernel.browsers.playwright.execute`; drift simulation |
| `src/task.ts` | Task instruction and ground-truth check |
| `src/bench.ts` | Agent vs replay benchmark |
| `test/` | Offline fixture and tests |
