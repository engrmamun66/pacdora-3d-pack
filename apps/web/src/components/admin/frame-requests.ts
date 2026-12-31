/** What a page in a frame asks its server, watched from outside, so the frame is not taken away while something is being saved. */
export interface FrameRequests {
  /** Something is being saved, or the page is still reading back what it saved. */
  busy: () => boolean;
  /** Resolves when that is over: false = a save failed meanwhile, or it took longer than `limit` ms. */
  settle: (limit?: number) => Promise<boolean>;
}

/** Two looks in a row without a request mean it is over: one save can be several requests, one after the other. */
const LOOK_EVERY = 100;
const QUIET_LOOKS = 2;

export function watchRequests(win: { fetch: typeof fetch }): FrameRequests {
  const send = win.fetch;
  let running = 0;
  let saved = false;
  let failed = false;
  win.fetch = async (input, init) => {
    const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
    const writes = method !== "GET" && method !== "HEAD";
    running++;
    if (writes) saved = true;
    try {
      const res = await send.call(win, input, init);
      if (writes && !res.ok) failed = true;
      return res;
    } catch (e) {
      if (writes) failed = true;
      throw e;
    } finally {
      running--;
    }
  };
  const busy = () => saved && running > 0;
  return {
    busy,
    settle: async (limit = 20_000) => {
      if (!busy()) return true;
      failed = false;
      const end = Date.now() + limit;
      for (let quiet = 0; quiet < QUIET_LOOKS; quiet = running > 0 ? 0 : quiet + 1) {
        if (Date.now() >= end) return false;
        await new Promise((r) => setTimeout(r, LOOK_EVERY));
      }
      return !failed;
    },
  };
}
