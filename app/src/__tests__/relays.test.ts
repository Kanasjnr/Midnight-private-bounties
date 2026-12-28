import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Sub { url: string; onevent: (e: unknown) => void; oneose: () => void; onclose: () => void; closed: boolean }
const subs: Sub[] = [];
vi.mock("nostr-tools/pool", () => ({
  SimplePool: class {
    maxWaitForConnection = 3_000;
    subscribeMany([url]: string[], _f: unknown, p: Omit<Sub, "url" | "closed">) {
      const s: Sub = { url: url!, ...p, closed: false };
      subs.push(s);
      return { close: () => void (s.closed = true) };
    }
  },
}));
import { reachStore, RELAYS, tagStore } from "~/lib/relays";
import { CHAT_KIND } from "~/midnight/chat";

const event = (id: string, tag: string) => ({ id, kind: CHAT_KIND, content: "x", tags: [["z", tag]] });
/** As the pool does it: a failure calls `oneose`, then `onclose`. */
const fail = (s: Sub) => (s.oneose(), s.onclose());

describe("reading from relays", () => {
  beforeEach(() => (vi.useFakeTimers(), void (subs.length = 0)));
  afterEach(() => void vi.useRealTimers());

  it("tries a relay again that couldn't be reached, says when none can, and stops when nobody reads", async () => {
    const [events, reach] = [tagStore("t1"), reachStore("t1")];
    const stops = [events.subscribe(() => {}), reach.subscribe(() => {})];
    expect(subs.map((s) => s.url)).toEqual(RELAYS);
    expect(reach.get()).toBe("waiting");
    for (const s of [...subs]) fail(s);
    await vi.advanceTimersByTimeAsync(0);
    expect(reach.get()).toBe("none");

    await vi.advanceTimersByTimeAsync(3_000);
    expect(subs).toHaveLength(2 * RELAYS.length);
    const again = subs.at(-1)!;
    again.onevent(event("a", "t1"));
    again.oneose();
    await vi.advanceTimersByTimeAsync(0);
    expect(events.get().map((e) => e.id)).toEqual(["a"]);
    expect(reach.get()).toBe("ok");

    fail(subs.at(-2)!); // waiting to be tried again when everyone leaves
    for (const stop of stops) stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(subs).toHaveLength(2 * RELAYS.length);
    expect(again.closed).toBe(true);
  });
});
