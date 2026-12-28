import type { Route } from "~/router";
import { clockStore, useStore } from "~/lib/store";
import { cleanTitle } from "~/lib/sanitize";
import { useSession } from "~/session";
import { useTx } from "~/tx";

const NAMES: Partial<Record<Route["name"], string>> = {
  mine: "My bounties",
  setup: "Set up",
  settings: "Board settings",
  issue: "Issue a record",
  backup: "Keys and backup",
  post: "Post a bounty",
  "post-answer": "Post a verified answer",
  "post-work": "Post reviewed work",
  "open-board": "Open a board",
};

/** The tab's title: the page, or the wait for a second approval, which people leave the tab for. */
export function PageTitle({ route }: { route: Route }) {
  const { items } = useSession();
  const { entries } = useTx();
  const item = route.name === "bounty" || route.name === "work" ? items.find((b) => b.idHex === route.id) : undefined;
  const page = item ? cleanTitle(item.title) : NAMES[route.name];
  const name = page ? `${page} · Private Bounties` : "Private Bounties";
  const running = entries.find((e) => e.state === "running");
  if (running?.phase === "waiting" && running.until !== undefined) return <Waiting until={running.until} name={name} />;
  return <title>{running?.phase === "wallet" ? `Approve in your wallet · ${name}` : name}</title>;
}

const seconds = clockStore(1_000, (ms) => Math.floor(ms / 1000));

function Waiting({ until, name }: { until: number; name: string }) {
  const left = Math.max(0, Math.ceil(until / 1000) - useStore(seconds));
  return <title>{`${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} to approve · ${name}`}</title>;
}
