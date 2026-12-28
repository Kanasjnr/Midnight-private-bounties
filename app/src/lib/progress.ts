// Where a bounty stands, as a short line of steps and whose move it is.
import { Status } from "@/midnight/private-bounties-api";
import { endsAt, WorkStatus, type WorkView } from "~/midnight/work-api";

export interface Progress {
  steps: string[];
  /** The step it's on. `steps.length` when all are done. */
  at: number;
  /** Whose move it is, in words. */
  turn: string;
  yours: boolean;
}

const WORK_STEPS = ["Open", "In progress", "In review", "Accepted", "Paid"];

export function workProgress(v: WorkView, now: bigint): Progress {
  const you = (yours: boolean, a: string, b: string) => ({ yours, turn: yours ? a : b });
  const steps = WORK_STEPS;
  switch (v.status) {
    case WorkStatus.OPEN:
      if (now >= v.terms.deadline) return { steps, at: 0, ...you(v.mine, "Your turn: refund the reward", "It ended without anyone earning the reward") };
      return { steps, at: 0, ...(v.terms.firstToClaim ? you(false, "", "Waiting for someone to take it") : you(v.mine, "Your turn: pick someone once they apply", "The poster is choosing who works on it")) };
    case WorkStatus.ASSIGNED:
      if (now >= endsAt(v)) return { steps, at: 1, ...you(v.mine, "Your turn: the time to deliver ran out, so you can reopen it", "The time to deliver ran out") };
      return { steps, at: 1, ...you(v.assignedToMe, "Your turn: deliver the work", "The contributor is working on it") };
    case WorkStatus.SUBMITTED:
      if (now < v.until) return { steps, at: 2, ...you(v.mine, "Your turn: review the work", "The poster is reviewing the work") };
      return { steps, at: 3, ...you(v.assignedToMe, "Your turn: claim the reward", "The contributor can claim the reward") };
    case WorkStatus.APPROVED:
      return { steps, at: 3, ...you(v.assignedToMe, "Your turn: claim the reward", "The contributor can claim the reward") };
    case WorkStatus.REJECTED:
      return {
        steps: ["Open", "In progress", "Not accepted", "Arbiter decides"],
        at: 3,
        ...(now < v.until ? you(v.arbiterMe, "Your turn: decide whether to overturn it", "The arbiter can still overturn it") : you(v.mine, "Your turn: reopen the work", "The rejection stands")),
      };
    case WorkStatus.PAID:
      return { steps, at: steps.length, yours: false, turn: "Finished: the contributor was paid" };
    default:
      return { steps: ["Open", "Refunded"], at: 2, yours: false, turn: "Finished: the reward went back to the poster" };
  }
}

/** `readyAt` is when this account's second approval can go out, if it's half way through a solve. */
export function answerProgress(b: { status: Status; mine: boolean; deadline: bigint; read: boolean; readyAt: bigint | null; oneStep?: boolean }, now: bigint): Progress {
  const steps = b.mine ? ["Open", "Solved and paid", "Answer read"] : b.oneStep ? ["Find the answer", "Approve", "Paid"] : ["Find the answer", "First approval", "Wait", "Second approval", "Paid"];
  if (b.status === Status.REFUNDED) return { steps: ["Open", "Refunded"], at: 2, yours: false, turn: "Finished: the reward went back to the poster" };
  if (b.status === Status.SOLVED) {
    if (b.mine) return b.read ? { steps, at: 3, yours: false, turn: "Finished" } : { steps, at: 2, yours: true, turn: "Your turn: read the answer" };
    return { steps: ["Open", "Solved and paid"], at: 2, yours: false, turn: "Finished: the solver was paid" };
  }
  if (now >= b.deadline) return { steps: ["Open", "Ended"], at: 1, yours: b.mine, turn: b.mine ? "Your turn: refund the reward" : "It ended without a right answer" };
  if (b.mine) return { steps, at: 0, yours: false, turn: "Waiting for someone to solve it" };
  if (b.readyAt === null) return { steps, at: 0, yours: true, turn: "Open to anyone: the first right answer wins" };
  return now < b.readyAt ? { steps, at: 2, yours: false, turn: "Waiting, so nobody can copy your answer" } : { steps, at: 3, yours: true, turn: "Your turn: send the answer" };
}
