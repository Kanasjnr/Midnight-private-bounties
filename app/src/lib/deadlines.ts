// Moments nothing on chain announces: a review time that runs out, a delivery
// that's due, a reward that's about to go back. Worked out from the board and
// the clock, and shown in the bell beside what did happen on chain.
import { endsAt, WorkStatus, type WorkView } from "~/midnight/work-api";

export interface Moment {
  key: string;
  idHex: string;
  title: string;
  /** Seconds. */
  at: bigint;
  text: string;
}

const DAY = 86_400n;
const HOUR = 3_600n;

/** What has come due for this account in one piece of reviewed work, up to `now`. */
export function workMoments(v: WorkView, collectWindow: bigint, now: bigint): Moment[] {
  const out: Moment[] = [];
  const add = (name: string, at: bigint, text: string) => {
    if (at <= now) out.push({ key: `due:${v.idHex}:${name}:${at}`, idHex: v.idHex, title: v.title, at, text });
  };
  /** A day before, or an hour before when the whole window is short. */
  const before = (end: bigint, window: bigint) => (window > 2n * DAY ? end - DAY : window > 2n * HOUR ? end - HOUR : null);
  const soon = (name: string, end: bigint, window: bigint, text: string) => {
    const at = before(end, window);
    if (at !== null && now < end) add(name, at, text);
  };
  const t = v.terms;
  if (v.status === WorkStatus.ASSIGNED) {
    const end = endsAt(v);
    if (v.assignedToMe) {
      soon("deliver-soon", end, t.deliveryWindow, "Your work is due soon");
      add("deliver-late", end, "Your time to deliver ran out");
    }
    if (v.mine) add("overdue", end, "They didn't deliver in time: you can reopen it");
  }
  if (v.status === WorkStatus.SUBMITTED) {
    if (v.mine) {
      soon("review-soon", v.until, t.reviewWindow, "Your time to review ends soon");
      add("review-over", v.until, "Your review time ended: they can claim the reward");
    }
    if (v.assignedToMe) add("claim", v.until, "The review time is over: claim your reward");
  }
  if (v.status === WorkStatus.SUBMITTED || v.status === WorkStatus.APPROVED) {
    const end = v.until + collectWindow;
    if (v.assignedToMe && now < end) add("claim-soon", end - 7n * DAY, "Claim your reward this week, or it can go back to the poster");
    if (v.mine) add("refund", end, "Nobody claimed the reward: you can refund it");
  }
  if (v.status === WorkStatus.REJECTED) {
    if (v.arbiterMe) soon("appeal-soon", v.until, t.appealWindow, "Your time to overturn a rejection ends soon");
    if (v.mine) add("appeal-over", v.until, "The appeal time is over: you can reopen the work");
  }
  if (v.mine && v.status === WorkStatus.OPEN) add("ended", t.deadline, "Nobody earned the reward: you can refund it");
  return out;
}

/** The same for a verified answer: a refund that's ready, and a second approval that is. */
export function answerMoments(b: { idHex: string; title: string; mine: boolean; open: boolean; deadline: bigint; readyAt: bigint | null }, now: bigint): Moment[] {
  if (!b.open) return [];
  const base = { idHex: b.idHex, title: b.title };
  if (b.mine) return now >= b.deadline ? [{ ...base, key: `due:${b.idHex}:ended`, at: b.deadline, text: "Nobody solved it: you can refund the reward" }] : [];
  if (b.readyAt === null || now < b.readyAt || now >= b.deadline) return [];
  return [{ ...base, key: `due:${b.idHex}:finish:${b.readyAt}`, at: b.readyAt, text: "Your answer can be sent now: one more approval" }];
}
