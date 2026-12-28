// The Nostr side of chat (spike Q15): one pool for the whole page, writing to
// several relays and merging what comes back by event ID, so one relay being
// down or refusing us doesn't stop a conversation. Events are kept in
// localStorage per tag as they arrived (still encrypted), so a thread shows
// at once on reload and survives a relay forgetting it.
import { SimplePool } from "nostr-tools/pool";
import type { Event } from "nostr-tools/pure";
import { storage } from "@/lib/storage";
import { externalStore, type Store } from "~/lib/store";
import { CHAT_KIND } from "~/midnight/chat";

/** The relays from Q15 that took our events, live and by tag. */
export const RELAYS = ["wss://relay.primal.net", "wss://relay.snort.social", "wss://nos.lol", "wss://nostr.mom", "wss://offchain.pub"];

const CACHE_MAX = 500;
/** Larger than any message or application the app sends; anything bigger is junk. */
const EVENT_MAX = 32_768;
let pool: SimplePool | null = null;
const getPool = () => (pool ??= newPool());
function newPool(): SimplePool {
  const p = new SimplePool({ enablePing: true, enableReconnect: true });
  // Its default is 3 seconds, which a busy computer can miss on every relay.
  p.maxWaitForConnection = 15_000;
  return p;
}
/** How long before trying a relay again that couldn't be reached or closed on us. */
const AGAIN_MS = [3_000, 10_000, 30_000, 60_000];

const cacheKey = (tag: string) => `private-bounties-app:relay:${tag}`;

function cached(tag: string): Event[] {
  try {
    const v = JSON.parse(storage.get(cacheKey(tag)) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as Event[]) : [];
  } catch {
    return [];
  }
}

/** Whether any relay has answered for a tag: "waiting" until the first one has, or all have failed. */
export type Reach = "waiting" | "ok" | "none";
interface Entry {
  store: Store<Event[]>;
  reach: Store<Reach>;
  add: (e: Event) => void;
}
const stores = new Map<string, Entry>();

/** Every event under one tag: the cache first, then live from the relays for as long as someone reads it. */
export function tagStore(tag: string): Store<Event[]> {
  return entry(tag).store;
}

/** Whether the relays can be reached for a tag. It changes only while someone reads the tag's events. */
export function reachStore(tag: string): Store<Reach> {
  return entry(tag).reach;
}

function entry(tag: string): Entry {
  let e = stores.get(tag);
  if (e) return e;
  let events = cached(tag);
  let publish: ((v: Event[]) => void) | null = null;
  const add = (ev: Event) => {
    if (ev.content.length > EVENT_MAX) return;
    if (ev.kind !== CHAT_KIND || !ev.tags.some((t) => t[0] === "z" && t[1] === tag) || events.some((x) => x.id === ev.id)) return;
    events = [...events, ev].slice(-CACHE_MAX);
    storage.set(cacheKey(tag), JSON.stringify(events));
    publish?.(events);
  };
  const store = externalStore<Event[]>(events, (set) => {
    publish = set;
    const stops = RELAYS.map((url) => follow(url, tag, add, (ok) => note(url, ok)));
    return () => {
      publish = null;
      for (const stop of stops) stop();
    };
  });
  const answers = new Map<string, boolean>();
  let reached: Reach = "waiting";
  let tell: ((v: Reach) => void) | null = null;
  const note = (url: string, ok: boolean) => {
    answers.set(url, ok);
    reached = [...answers.values()].some(Boolean) ? "ok" : answers.size === RELAYS.length ? "none" : "waiting";
    tell?.(reached);
  };
  const reach = externalStore<Reach>(reached, (set) => {
    tell = set;
    set(reached);
    return () => {
      tell = null;
    };
  });
  e = { store, reach, add };
  stores.set(tag, e);
  return e;
}

/**
 * Reads a tag from one relay until stopped. The pool reconnects a connection
 * that drops, but gives up for good on one it couldn't open, or that the relay
 * closed, so those are tried again here.
 */
function follow(url: string, tag: string, onevent: (e: Event) => void, answered: (ok: boolean) => void): () => void {
  let live = true;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sub: { close: () => void } | undefined;
  const start = () => {
    let failed = false;
    // The pool checks each event's signature before handing it over.
    sub = getPool().subscribeMany([url], { kinds: [CHAT_KIND], "#z": [tag] }, {
      onevent,
      // Also called just before `onclose` when it fails, so look again after that.
      oneose: () =>
        queueMicrotask(() => {
          if (!live || failed) return;
          tries = 0;
          answered(true);
        }),
      onclose: () => {
        failed = true;
        if (!live) return;
        answered(false);
        timer = setTimeout(start, AGAIN_MS[Math.min(tries++, AGAIN_MS.length - 1)]);
      },
    });
  };
  start();
  return () => {
    live = false;
    clearTimeout(timer);
    sub?.close();
  };
}

/** Sends an event to every relay. Resolves once one has taken it, and shows it locally at once. */
export async function send(ev: Event): Promise<void> {
  const tag = ev.tags.find((t) => t[0] === "z")?.[1];
  try {
    await Promise.any(getPool().publish(RELAYS, ev));
  } catch {
    throw new Error("No relay took the message. Check your connection and try again.");
  }
  if (tag) entry(tag).add(ev);
}
