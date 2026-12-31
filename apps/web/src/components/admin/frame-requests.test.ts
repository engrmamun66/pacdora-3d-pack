import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchRequests } from "./frame-requests";

/** A window whose requests end when the test says so. */
function frame() {
  const open: { url: string; done: (status?: number) => void; fail: () => void }[] = [];
  const win = {
    fetch: ((url: string) => new Promise<Response>((ok, no) => open.push({ url, done: (status = 200) => ok(new Response(null, { status })), fail: () => no(new Error("offline")) }))) as unknown as typeof fetch,
  };
  return { win, open, watched: watchRequests(win) };
}

describe("watchRequests", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** The answer of `settle`, "waiting" while there is none. */
  const watch = (p: Promise<boolean>) => {
    const seen: { answer: boolean | "waiting" } = { answer: "waiting" };
    void p.then((v) => (seen.answer = v));
    return seen;
  };

  it("does not wait for pages and pictures that are only read", async () => {
    const f = frame();
    void f.win.fetch("/texture.png");
    expect(f.watched.busy()).toBe(false);
    expect(await f.watched.settle()).toBe(true);
  });

  it("waits for a save, for the next request of the same save, and for reading it back", async () => {
    const f = frame();
    void f.win.fetch("/save", { method: "POST" }).then(() => f.win.fetch("/picture", { method: "PUT" })).then(() => f.win.fetch("/page"));
    const seen = watch(f.watched.settle());
    for (const url of ["/save", "/picture", "/page"]) {
      await vi.advanceTimersByTimeAsync(3000);
      expect(seen.answer).toBe("waiting");
      const last = f.open.at(-1);
      expect(last?.url).toBe(url);
      last?.done();
    }
    await vi.advanceTimersByTimeAsync(300);
    expect(seen.answer).toBe(true);
    expect(f.watched.busy()).toBe(false);
  });

  it("says when the save failed, but not when an earlier one did", async () => {
    const f = frame();
    const refused = watch((void f.win.fetch("/save", { method: "POST" }), f.watched.settle()));
    f.open.at(-1)?.done(500);
    await vi.advanceTimersByTimeAsync(300);
    expect(refused.answer).toBe(false);
    const lost = watch((void f.win.fetch("/save", { method: "DELETE" }).catch(() => undefined), f.watched.settle()));
    f.open.at(-1)?.fail();
    await vi.advanceTimersByTimeAsync(300);
    expect(lost.answer).toBe(false);
    const good = watch((void f.win.fetch(new Request("http://x/save", { method: "PATCH" })), f.watched.settle()));
    f.open.at(-1)?.done();
    await vi.advanceTimersByTimeAsync(300);
    expect(good.answer).toBe(true);
  });

  it("stops waiting at the limit", async () => {
    const f = frame();
    void f.win.fetch("/save", { method: "POST" });
    const seen = watch(f.watched.settle(1000));
    await vi.advanceTimersByTimeAsync(1200);
    expect(seen.answer).toBe(false);
  });
});
