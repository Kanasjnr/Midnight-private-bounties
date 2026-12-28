import { useState, type ReactNode } from "react";
import type { BoardItem } from "~/lib/items";
import { night, ago } from "~/lib/format";
import { cleanTitle } from "~/lib/sanitize";
import { Countdown } from "~/components/countdown";
import { Button, Chip, cx, StatusText } from "~/components/ui";

const ROW = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 sm:grid-cols-[minmax(0,1fr)_110px_160px_170px]";

const PAGE = 25;

/** Rows of bounties of either kind, as on the board and in My bounties. */
export function BountyTable({
  rows,
  now,
  copies,
  empty,
  footer,
}: {
  rows: BoardItem[];
  now: bigint;
  /** Bounties whose text copies an earlier one. */
  copies?: ReadonlySet<string>;
  empty: string;
  footer?: ReactNode;
}) {
  const [shown, setShown] = useState(PAGE);
  return (
    <div className="overflow-hidden rounded-lg border border-line">
      <div className={cx(ROW, "border-b border-line px-5 py-2.5 text-xs font-medium tracking-wider text-faint uppercase")}>
        <span>Bounty</span>
        <span className="hidden text-right sm:block">Reward</span>
        <span className="hidden sm:block">Time</span>
        <span>Status</span>
      </div>
      {rows.length === 0 && <div className="px-5 py-10 text-center text-muted">{empty}</div>}
      {rows.slice(0, shown).map((b) => {
        const soon = "to" in b.clock && b.clock.to > now && b.clock.to - now < 3_600n;
        const time = "to" in b.clock ? <Countdown deadline={b.clock.to} before={b.clock.before} after={b.clock.after} /> : b.clock.text;
        return (
          <a key={`${b.kind}:${b.idHex}`} href={b.href} className={cx(ROW, "border-b border-line-soft px-5 py-3.5 text-inherit no-underline transition-colors last:border-b-0 hover:bg-raised")}>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="flex flex-wrap items-center gap-2">
                <span className="text-base font-medium tracking-tight">{cleanTitle(b.title) || "Untitled"}</span>
                {b.mine && <Chip>Yours</Chip>}
                {b.working && <Chip className="border-private/40 text-private">You're on it</Chip>}
                {b.applied && <Chip>{b.lost ? "You had it" : b.takenByOther ? "Someone else was picked" : "You applied"}</Chip>}
                {b.arbiter && <Chip>You're the arbiter</Chip>}
                {b.halfDone && b.active && <Chip className="border-private/40 text-private">Half done</Chip>}
                {copies?.has(b.idHex) && <Chip className="border-warn-line text-warn">Copies an earlier bounty</Chip>}
              </span>
              <span className="truncate text-sm text-muted">
                <span className="font-medium text-fg-2">{b.kind === "work" ? "Reviewed" : "Verified"}</span> <span className="text-faint">· {b.sub}</span>
                {b.postedAt !== null && <span className="text-faint"> · posted {ago(b.postedAt, now)}</span>}
                </span>
              <span className="text-sm sm:hidden">
                {b.reward !== null && <span className="font-medium text-fg-2">{night(b.reward)} NIGHT · </span>}
                <span className={soon ? "text-warn" : "text-muted"}>{time}</span>
              </span>
            </span>
            <span className="hidden text-right text-[15px] font-medium whitespace-nowrap tabular sm:block">
              {b.reward !== null ? night(b.reward) : "–"} <span className="text-xs text-faint">NIGHT</span>
            </span>
            <span className={cx("hidden text-sm sm:block", soon ? "text-warn" : "text-fg-2")}>
              {time}
            </span>
            <span className="text-sm">
              <StatusText {...b.status} />
            </span>
          </a>
        );
      })}
      {rows.length > shown && (
        <div className="border-t border-line-soft px-5 py-3 text-center">
          <Button variant="quiet" onClick={() => setShown(shown + PAGE)}>
            Show {Math.min(PAGE, rows.length - shown)} more of {rows.length}
          </Button>
        </div>
      )}
      {footer}
    </div>
  );
}

