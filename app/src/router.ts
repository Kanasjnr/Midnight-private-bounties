// Hash routes, so the page never reloads: a proof or a wallet approval in
// flight keeps going while you move around.
import { useMemo } from "react";
import { storage } from "@/lib/storage";
import { externalStore, useStore } from "~/lib/store";

export type Route =
  | { name: "board" }
  | { name: "mine" }
  | { name: "setup" }
  /** The board's contracts, invites and proofs. */
  | { name: "settings" }
  | { name: "issue" }
  | { name: "backup" }
  /** A shared board link: the network and the board code. */
  | { name: "open-board"; network: string; code: string; label?: string }
  | { name: "post" }
  | { name: "post-answer" }
  | { name: "post-work" }
  /** A bounty on the board at `address`, which may not be the one this browser has joined. */
  | { name: "bounty"; address: string; id: string }
  /** Reviewed work on the reviewed-work contract at `address`. */
  | { name: "work"; address: string; id: string };

const HEX = /^[0-9a-f]+$/;

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return "";
  }
}

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "mine") return { name: "mine" };
  if (parts[0] === "setup") return { name: "setup" };
  if (parts[0] === "settings") return { name: "settings" };
  if (parts[0] === "issue") return { name: "issue" };
  if (parts[0] === "backup") return { name: "backup" };
  if (parts[0] === "board" && (parts.length === 3 || parts.length === 4) && /^[a-z]+$/.test(parts[1]!)) {
    return { name: "open-board", network: parts[1]!, code: parts[2]!.toLowerCase(), ...(parts[3] ? { label: decoded(parts[3]) } : {}) };
  }
  if (parts[0] === "post") return parts[1] === "answer" ? { name: "post-answer" } : parts[1] === "work" ? { name: "post-work" } : { name: "post" };
  if ((parts[0] === "b" || parts[0] === "w") && parts.length === 3) {
    const [, address, id] = parts.map((p) => p.toLowerCase());
    if (address && id && HEX.test(address) && HEX.test(id) && id.length === 64) return { name: parts[0] === "b" ? "bounty" : "work", address, id };
  }
  return { name: "board" };
}

export function href(route: Route): string {
  switch (route.name) {
    case "board":
      return "#/";
    case "bounty":
      return `#/b/${route.address}/${route.id}`;
    case "work":
      return `#/w/${route.address}/${route.id}`;
    case "post-answer":
      return "#/post/answer";
    case "post-work":
      return "#/post/work";
    case "open-board":
      return `#/board/${route.network}/${route.code}${route.label ? `/${encodeURIComponent(route.label)}` : ""}`;
    default:
      return `#/${route.name}`;
  }
}

export function go(route: Route): void {
  window.location.hash = href(route);
}

// The page someone was on when they were sent to setup, so setup can put them
// back there. Kept in storage because installing a wallet needs a reload.
const RETURN_KEY = "private-bounties-app:return-to";
const NEEDS_SETUP: ReadonlySet<Route["name"]> = new Set(["bounty", "work", "post", "post-answer", "post-work"]);

/** Where setup should lead back to, or null. */
export function returnTo(): Route | null {
  const r = parseRoute(storage.get(RETURN_KEY) ?? "");
  return NEEDS_SETUP.has(r.name) ? r : null;
}

export function forgetReturn(): void {
  storage.remove(RETURN_KEY);
}

// Guarded so this module also loads outside a browser (the Node-run tests).
const hash = externalStore(typeof window === "undefined" ? "" : window.location.hash, (set) => {
  const onChange = () => {
    const left = parseRoute(hash.get());
    if (parseRoute(window.location.hash).name === "setup" && NEEDS_SETUP.has(left.name)) storage.set(RETURN_KEY, hash.get());
    set(window.location.hash);
    window.scrollTo({ top: 0 });
    // Without a page load, a screen reader and the Tab key would stay on the link that was pressed.
    window.requestAnimationFrame(() => document.getElementById("main")?.focus({ preventScroll: true }));
  };
  set(window.location.hash);
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
});

export function useRoute(): Route {
  const h = useStore(hash);
  return useMemo(() => parseRoute(h), [h]);
}
