// Step executor shared by the live agent (Playwright over CDP, on your machine)
// and the compiled replay (Kernel's playwright.execute, inside the browser VM).
// It is plain JavaScript in a string so the exact same code runs in both places.
//
// Rules that make replays safe:
// - Every target must match exactly ONE element. Zero or many = drift, never a guess.
// - Drags are checked for their effect, not just "the call returned".

export type Step =
  | { op: "goto"; url: string }
  | { op: "click"; role: string; name: string }
  | { op: "clickText"; text: string }
  | { op: "fill"; role: string; name: string; text: string }
  | { op: "press"; key: string }
  | { op: "drag"; source: string; target: string };

export const HELPERS_SOURCE = String.raw`
async function __one(loc, what) {
  const n = await loc.count();
  if (n === 0) throw new Error("DRIFT missing: " + what);
  if (n > 1) throw new Error("DRIFT ambiguous (" + n + " matches): " + what);
  return loc;
}

// Only visible elements count. A hidden match (e.g. inside a closed menu)
// would otherwise make Playwright wait 30 s before failing.
async function __byText(page, text) {
  return __one(page.getByText(text, { exact: true }).filter({ visible: true }), 'visible text "' + text + '"');
}

async function __byRole(page, role, name) {
  return __one(page.getByRole(role, { name, exact: true }).filter({ visible: true }), role + ' "' + name + '"');
}

async function __drag(page, source, target) {
  const srcText = await __byText(page, source);
  // Drag the card, not just its title: climb to the nearest draggable container.
  const handle = await srcText.evaluateHandle((el) =>
    el.closest('[aria-roledescription="sortable"],[draggable="true"],[data-rbd-draggable-id]') || el
  );
  const src = handle.asElement();
  const tgt = await __byText(page, target);
  await src.scrollIntoViewIfNeeded();
  const a = await src.boundingBox();
  const b = await tgt.boundingBox();
  if (!a || !b) throw new Error("DRIFT not visible: drag endpoints");
  const sx = a.x + a.width / 2, sy = a.y + Math.min(20, a.height / 2);
  const tx = b.x + b.width / 2, ty = b.y + b.height + 40;
  // A text selection left over from an earlier drag makes the browser start a
  // native drag of that text instead, which cancels the pointer events.
  await page.evaluate(() => window.getSelection() && window.getSelection().removeAllRanges());
  // Pointer-sensor libraries (dnd-kit etc.) need real, stepped movement
  // past an activation distance. A single jump is ignored.
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + 8, sy + 8, { steps: 4 });
  await page.mouse.move(tx, ty, { steps: 20 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  // Effect check: the card must now sit in the target's column
  // (same left edge as the target heading, within tolerance).
  const after = await (await __byText(page, source)).boundingBox();
  const tb = await (await __byText(page, target)).boundingBox();
  if (!after || !tb || Math.abs(after.x - tb.x) > 60) {
    throw new Error('EFFECT not applied: "' + source + '" did not land under "' + target + '"');
  }
}

async function runStep(page, step) {
  switch (step.op) {
    case "goto":
      await page.goto(step.url, { waitUntil: "domcontentloaded" });
      break;
    case "click":
      await (await __byRole(page, step.role, step.name)).click({ timeout: 5000 });
      break;
    case "clickText":
      await (await __byText(page, step.text)).click({ timeout: 5000 });
      break;
    case "fill":
      await (await __byRole(page, step.role, step.name)).fill(step.text, { timeout: 5000 });
      break;
    case "press":
      await page.keyboard.press(step.key);
      break;
    case "drag":
      await __drag(page, step.source, step.target);
      break;
    default:
      throw new Error("Unknown step op: " + step.op);
  }
  await page.waitForLoadState("domcontentloaded");
  await page.waitForTimeout(250);
}

async function snapshot(page) {
  const s = await page.locator("body").ariaSnapshot();
  return "URL: " + page.url() + "\n" + (s.length > 12000 ? s.slice(0, 12000) + "\n...[truncated]" : s);
}
`;

type Loaded = {
  runStep: (page: unknown, step: Step) => Promise<void>;
  snapshot: (page: unknown) => Promise<string>;
};

export function loadHelpers(): Loaded {
  // Same source the replay runs remotely; evaluated locally for the agent.
  return new Function(HELPERS_SOURCE + "\nreturn { runStep, snapshot };")() as Loaded;
}
