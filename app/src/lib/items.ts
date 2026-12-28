// One row type for the board, whatever kind of bounty it is: a verified answer
// (the preimage template) or reviewed work. The board's filters, totals and
// table work on these.
import { Status, type BountyView } from "@/midnight/private-bounties-api";
import { WorkStatus, windowEnd, endsAt, workActionError, type WorkLedger, type WorkView } from "~/midnight/work-api";
import { TEMPLATES, type TemplateView } from "~/midnight/verified-api";
import { statusOf, type Tone } from "~/lib/board";
import { cleanDetails, cleanTitle } from "~/lib/sanitize";
import { href } from "~/router";

export type Kind = "work" | "answer";

export interface BoardItem {
  kind: Kind;
  idHex: string;
  title: string;
  details: string;
  reward: bigint | null;
  postedAt: bigint | null;
  /** The final deadline. */
  deadline: bigint;
  mine: boolean;
  /** Reviewed work assigned to this browser. */
  working: boolean;
  /** Reviewed work this account applied for, or once had: it isn't assigned to them now. */
  applied: boolean;
  /** Of those, one they had and lost: rejected, or out of time. */
  lost: boolean;
  /** This account can overturn a rejection of it. */
  arbiter: boolean;
  /** This account has sent the first half of an answer. */
  halfDone: boolean;
  /** Reviewed work somebody else has now. */
  takenByOther: boolean;
  /** Still in play: not paid, refunded, or past its deadline unclaimed. */
  active: boolean;
  /** Still holding its reward in escrow. */
  escrowed: boolean;
  paid: boolean;
  status: { label: string; tone: Tone };
  /** What the time column counts down to, and how it's worded. */
  clock: { to: bigint; before: string; after: string } | { text: string };
  /** The line under the title. */
  sub: string;
  href: string;
  /** What this browser should do about it, if anything. */
  needs: Need | null;
  /** Paid to this browser: solved here, or reviewed work it delivered. */
  earnedHere: boolean;
}

export type Need = "read" | "refund" | "review" | "deliver" | "collect" | "finish" | "overturn" | "reopen";

/** Which part of My bounties a row belongs in. */
export function mineGroup(b: BoardItem): "turn" | "waiting" | "finished" | null {
  if (b.needs) return "turn";
  if (!(b.mine || b.working || b.applied || b.arbiter || b.halfDone || b.earnedHere)) return null;
  // Someone else has it, or it's over.
  if (b.earnedHere || !b.escrowed || (b.applied && b.takenByOther)) return "finished";
  if (b.halfDone && !b.active) return "finished";
  return "waiting";
}

/** Per-browser marks the rows depend on. */
export interface Marks {
  read: ReadonlySet<string>;
  solvedHere: ReadonlySet<string>;
  /** "<id>:<time>" for each answer committed to. */
  committed?: ReadonlySet<string>;
}

/** The same for reviewed work, as "<contract>:<id>". */
export interface WorkMarks {
  applied: ReadonlySet<string>;
  worked: ReadonlySet<string>;
}

/** The app leaves 20 seconds for block time running behind (commitTo). */
const COMMIT_LAG = 20n;

/** When this account's commitment to bounty `idHex` can be used, in Unix seconds, or null. `marks` holds "<id>:<time>", and the last one counts. */
export function committedAt(marks: ReadonlySet<string>, idHex: string): bigint | null {
  let found: bigint | null = null;
  for (const m of marks) {
    const [id, at] = m.split(":");
    if (id === idHex && at && /^\d+$/.test(at)) found = BigInt(at);
  }
  return found;
}

function halfDone(b: { idHex: string; mine: boolean; status: Status; deadline: bigint }, now: bigint, marks: Marks): { halfDone: boolean; needs: Need | null } {
  const at = committedAt(marks.committed ?? new Set(), b.idHex);
  if (at === null || b.mine || marks.solvedHere.has(b.idHex)) return { halfDone: false, needs: null };
  const open = b.status === Status.OPEN && now < b.deadline;
  return { halfDone: true, needs: open && now >= at + COMMIT_LAG ? "finish" : null };
}

export function answerItem(b: BountyView, address: string, now: bigint, marks: Marks): BoardItem {
  const open = b.status === Status.OPEN;
  const half = halfDone(b, now, marks);
  const needs: Need | null = !b.mine
    ? half.needs
    : b.status === Status.SOLVED && !marks.read.has(b.idHex)
      ? "read"
      : open && now >= b.deadline
        ? "refund"
        : null;
  return {
    kind: "answer",
    idHex: b.idHex,
    title: b.title,
    details: b.details,
    reward: b.reward,
    postedAt: b.postedAt,
    deadline: b.deadline,
    mine: b.mine,
    working: false,
    applied: false,
    lost: false,
    arbiter: false,
    halfDone: half.halfDone,
    takenByOther: false,
    active: open && now < b.deadline,
    escrowed: open,
    paid: b.status === Status.SOLVED,
    status: statusOf(b, now),
    clock: open ? { to: b.deadline, before: "Ends in", after: "Ended" } : { text: b.status === Status.SOLVED ? "Solved" : "Refunded" },
    sub: "Secret answer",
    href: href({ name: "bounty", address, id: b.idHex }),
    needs,
    earnedHere: !b.mine && b.status === Status.SOLVED && marks.solvedHere.has(b.idHex),
  };
}

/** A factor or signed-record bounty: the same shape of row as a preimage one. */
export function templateItem(v: TemplateView, address: string, now: bigint, marks: Marks): BoardItem {
  const open = v.status === Status.OPEN;
  const half = halfDone(v, now, marks);
  return {
    kind: "answer",
    idHex: v.idHex,
    title: v.title,
    details: v.details,
    reward: v.reward,
    postedAt: v.postedAt,
    deadline: v.deadline,
    mine: v.mine,
    working: false,
    applied: false,
    lost: false,
    arbiter: false,
    halfDone: half.halfDone,
    takenByOther: false,
    active: open && now < v.deadline,
    escrowed: open,
    paid: v.status === Status.SOLVED,
    status: statusOf(v, now),
    clock: open ? { to: v.deadline, before: "Ends in", after: "Ended" } : { text: v.status === Status.SOLVED ? "Solved" : "Refunded" },
    sub: TEMPLATES[v.template].name,
    href: href({ name: "bounty", address, id: v.idHex }),
    needs: !v.mine ? half.needs : v.status === Status.SOLVED && !marks.read.has(v.idHex) ? "read" : open && now >= v.deadline ? "refund" : null,
    earnedHere: !v.mine && v.status === Status.SOLVED && marks.solvedHere.has(v.idHex),
  };
}

/** A reviewed-work bounty's status in words, from the viewer's side. */
export function workStatus(w: WorkView, now: bigint): { label: string; tone: Tone } {
  switch (w.status) {
    case WorkStatus.OPEN:
      if (now >= w.terms.deadline) return w.mine ? { label: "Refund ready", tone: "warn" } : { label: "Ended", tone: "muted" };
      if (windowEnd(w.terms.deliveryWindow, now) > w.terms.deadline) return { label: "Closed to new people", tone: "muted" };
      return w.terms.firstToClaim ? { label: "Open, first to take it", tone: "open" } : { label: "Taking applications", tone: "open" };
    case WorkStatus.ASSIGNED:
      return now < endsAt(w) ? { label: w.assignedToMe ? "Yours to deliver" : "Assigned", tone: "private" } : { label: "Overdue", tone: "warn" };
    case WorkStatus.SUBMITTED:
      return now < w.until ? { label: "In review", tone: "warn" } : { label: w.assignedToMe ? "Ready to claim" : "Review time over", tone: "ok" };
    case WorkStatus.APPROVED:
      return { label: w.assignedToMe ? "Accepted: claim it" : "Accepted", tone: "ok" };
    case WorkStatus.REJECTED:
      return now < w.until ? { label: "Appeal open", tone: "warn" } : { label: "Not accepted", tone: "muted" };
    case WorkStatus.PAID:
      return { label: "Paid", tone: "ok" };
    case WorkStatus.REFUNDED:
      return { label: "Refunded", tone: "muted" };
    default:
      return { label: "Unknown", tone: "muted" };
  }
}

const NO_MARKS: WorkMarks = { applied: new Set(), worked: new Set() };

export function workItem(w: WorkView, state: WorkLedger, address: string, now: bigint, marks: WorkMarks = NO_MARKS): BoardItem {
  const mark = `${address}:${w.idHex}`;
  const can = (a: Parameters<typeof workActionError>[0]) => workActionError(a, state, w, now) === null;
  const needs: Need | null = w.mine
    ? can("approve") && now < w.until
      ? "review"
      : can("refund")
        ? "refund"
        : can("reopen")
          ? "reopen"
          : null
    : w.assignedToMe
      ? can("submit")
        ? "deliver"
        : can("collect")
          ? "collect"
          : null
      : can("overturn")
        ? "overturn"
        : null;
  const final = w.status === WorkStatus.PAID || w.status === WorkStatus.REFUNDED;
  const expiredOpen = w.status === WorkStatus.OPEN && now >= w.terms.deadline;
  const clock: BoardItem["clock"] =
    w.status === WorkStatus.OPEN
      ? { to: w.terms.deadline, before: "Ends in", after: "Ended" }
      : w.status === WorkStatus.ASSIGNED
        ? { to: endsAt(w), before: "Due in", after: "Was due" }
        : w.status === WorkStatus.SUBMITTED
          ? { to: w.until, before: "Review ends in", after: "Review ended" }
          : w.status === WorkStatus.REJECTED
            ? { to: w.until, before: "Appeal ends in", after: "Appeal ended" }
            : { text: w.status === WorkStatus.PAID ? "Paid" : w.status === WorkStatus.REFUNDED ? "Refunded" : "Accepted" };
  return {
    kind: "work",
    idHex: w.idHex,
    title: w.title,
    details: w.details,
    reward: w.reward,
    postedAt: w.postedAt,
    deadline: w.terms.deadline,
    mine: w.mine,
    working: w.assignedToMe,
    applied: !w.mine && !w.assignedToMe && (marks.applied.has(mark) || marks.worked.has(mark)),
    lost: !w.mine && !w.assignedToMe && marks.worked.has(mark),
    arbiter: w.arbiterMe,
    halfDone: false,
    takenByOther: !w.assignedToMe && w.status !== WorkStatus.OPEN,
    active: !final && !expiredOpen,
    escrowed: !final,
    paid: w.status === WorkStatus.PAID,
    status: workStatus(w, now),
    clock,
    sub: w.terms.firstToClaim ? "First to take it" : "Applications",
    href: href({ name: "work", address, id: w.idHex }),
    needs,
    earnedHere: w.assignedToMe && w.status === WorkStatus.PAID,
  };
}

export interface ItemFilters {
  kind: Kind | "all";
  phase: "active" | "done";
  query: string;
  sort: "newest" | "reward" | "ending";
}

/** The rows the board lists for these filters, without hidden ones. */
export function filterItems(items: BoardItem[], f: ItemFilters, hidden: ReadonlySet<string>): BoardItem[] {
  const q = f.query.trim().toLowerCase();
  const desc = (x: bigint, y: bigint) => (x === y ? 0 : x > y ? -1 : 1);
  const order =
    f.sort === "reward"
      ? (a: BoardItem, b: BoardItem) => desc(a.reward ?? 0n, b.reward ?? 0n)
      : f.sort === "ending"
        ? (a: BoardItem, b: BoardItem) => -desc(a.deadline, b.deadline)
        : (a: BoardItem, b: BoardItem) => desc(a.postedAt ?? a.deadline, b.postedAt ?? b.deadline);
  return items
    .filter(
      (b) =>
        !hidden.has(b.idHex) &&
        (f.kind === "all" || b.kind === f.kind) &&
        (f.phase === "active") === b.active &&
        (q === "" || cleanTitle(b.title).toLowerCase().includes(q) || cleanDetails(b.details).toLowerCase().includes(q)),
    )
    .sort(order);
}

export interface Totals {
  inEscrow: bigint;
  active: number;
  paidOut: bigint;
}

export function itemTotals(items: BoardItem[]): Totals {
  let inEscrow = 0n;
  let paidOut = 0n;
  let active = 0;
  for (const b of items) {
    if (b.escrowed) inEscrow += b.reward ?? 0n;
    if (b.paid) paidOut += b.reward ?? 0n;
    if (b.active) active++;
  }
  return { inEscrow, active, paidOut };
}
