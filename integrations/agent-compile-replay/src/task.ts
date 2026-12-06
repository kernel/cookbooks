// The task from Kernel's "Playwright & Computer Use" cookbook, so results
// compare directly with a live agent run on the same site.

export const TASK = {
  id: "magnitasks-alice-done",
  startUrl: "https://www.magnitasks.com",
  instruction:
    "Go to the Tasks page, filter the board to Alice Johnson's tasks, then move every one of " +
    "Alice's tasks into the Done column. Check the board to confirm they are all in Done, then call the done tool.",
  // Ground-truth success check, run in the page. Independent of how the agent got there:
  // every card assigned to Alice must be in the Done column, and there must be at least one.
  checkSource: String.raw`
async (page) => {
  return await page.evaluate(() => {
    const names = ["To Do", "In Progress", "Done"];
    const heads = [...document.querySelectorAll("h1,h2,h3,h4")].filter((h) => names.includes(h.textContent.trim()));
    const colOf = (card) => {
      for (const h of heads) {
        let c = h;
        while (c.parentElement && !heads.some((o) => o !== h && c.parentElement.contains(o))) c = c.parentElement;
        if (c.contains(card)) return h.textContent.trim();
      }
      return null;
    };
    const cards = [...document.querySelectorAll('[aria-roledescription="sortable"]')];
    const alice = cards
      .filter((c) => [...c.querySelectorAll("img")].some((i) => i.alt === "Alice Johnson"))
      .map((c) => ({ title: (c.querySelector("h3") || c).textContent.trim(), column: colOf(c) }));
    const notDone = alice.filter((a) => a.column !== "Done");
    return { ok: alice.length > 0 && notDone.length === 0, alice, notDone };
  });
}`,
};

export type CheckResult = {
  ok: boolean;
  alice: { title: string; column: string | null }[];
  notDone: { title: string; column: string | null }[];
};
