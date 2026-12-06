import "dotenv/config";
import Kernel from "@onkernel/sdk";

let client: Kernel | undefined;
export const kernel = (): Kernel => (client ??= new Kernel()); // reads KERNEL_API_KEY on first use

export type Session = {
  id: string;
  cdpWsUrl: string;
  liveViewUrl?: string;
  replayId?: string;
};

export async function openSession(): Promise<Session> {
  const b = await kernel().browsers.create({ timeout_seconds: 300 });
  const s: Session = { id: b.session_id, cdpWsUrl: b.cdp_ws_url, liveViewUrl: b.browser_live_view_url };
  if (process.env.KERNEL_RECORD === "1") {
    const r = await kernel().browsers.replays.start(s.id);
    s.replayId = r.replay_id;
  }
  return s;
}

export async function closeSession(s: Session): Promise<string | undefined> {
  let replayUrl: string | undefined;
  if (s.replayId) {
    try {
      await kernel().browsers.replays.stop(s.replayId, { id_or_name: s.id });
      const list = await kernel().browsers.replays.list(s.id);
      replayUrl = (list as { replay_id: string; replay_view_url?: string }[])
        .find((r) => r.replay_id === s.replayId)?.replay_view_url;
    } catch (e) {
      console.warn("Could not stop/list replay:", (e as Error).message);
    }
  }
  await kernel().browsers.deleteByID(s.id);
  return replayUrl;
}
