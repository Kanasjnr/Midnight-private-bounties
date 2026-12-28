// One reviewed-work call as a button, disabled with the contract's reason when
// it would fail, and checked against the chain when it's lost sight of.
import type { ReactNode } from "react";
import type { Fee } from "~/lib/fees";
import { cleanTitle } from "~/lib/sanitize";
import { landedWork, workActionError, WorkStatus, type WorkAction, type WorkView } from "~/midnight/work-api";
import { href } from "~/router";
import { useSession } from "~/session";
import { Cost } from "~/components/cost";
import { Button } from "~/components/ui";

export const ACTION_LABELS: Record<WorkAction, string> = {
  claim: "Taking the work",
  assign: "Assigning work",
  release: "Giving notice",
  submit: "Submitting work",
  approve: "Accepting the work",
  reject: "Rejecting work",
  overturn: "Overturning the rejection",
  reopen: "Reopening work",
  collect: "Claiming the reward",
  refund: "Refunding the reward",
};

const FEE: Record<WorkAction, Fee> = {
  claim: "small",
  assign: "assign",
  release: "small",
  submit: "deliver",
  approve: "approve",
  reject: "small",
  overturn: "small",
  reopen: "small",
  collect: "collect",
  refund: "small",
};

const accepted = (v: WorkView) => v.status === WorkStatus.APPROVED || v.status === WorkStatus.PAID;

/** How the work looks once the call has gone through. */
const DONE: Record<WorkAction, (v: WorkView) => boolean> = {
  claim: (v) => v.assignedToMe,
  assign: (v) => v.contributor !== null,
  release: (v) => v.notice !== null,
  submit: (v) => v.assignedToMe && v.status !== WorkStatus.ASSIGNED,
  approve: accepted,
  reject: (v) => v.status !== WorkStatus.SUBMITTED && !accepted(v),
  overturn: accepted,
  reopen: (v) => v.status === WorkStatus.OPEN,
  collect: (v) => v.status === WorkStatus.PAID,
  refund: (v) => v.status === WorkStatus.REFUNDED,
};

export interface ActProps {
  v: WorkView;
  a: WorkAction;
  label: string;
  call: () => Promise<unknown>;
  variant?: "primary" | "ghost";
  /** Something the page wants first, such as a link. Shown beside the button. */
  missing?: string | null;
  /** Runs once it has gone through. */
  onDone?: () => void;
  /** Whether to say what it costs. */
  cost?: boolean;
}

export function Act({ v, a, label, call, variant = "primary", missing = null, onDone, cost = true }: ActProps) {
  const { work, now, run, deployment } = useSession();
  const { state, address, providers } = work;
  const busy = deployment.busy === ACTION_LABELS[a];
  const why = !state || !work.contract ? "Opening the board…" : (workActionError(a, state, v, now) ?? missing ?? (deployment.busy !== null && !busy ? "Wait for the other transaction to finish" : null));
  const go = async () => {
    const out = await run(ACTION_LABELS[a], cleanTitle(v.title) || "Untitled", call, {
      href: () => href({ name: "work", address: address!, id: v.idHex }),
      landed: providers && address ? () => landedWork(providers, address, v.idHex, DONE[a]) : undefined,
    });
    if (out !== null) onDone?.();
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" variant={variant} disabled={why !== null} busy={busy} onClick={() => void go()}>
          {label}
        </Button>
        {why && !busy && <span className="text-sm text-muted">{why}</span>}
      </div>
      {cost && !why && <Cost fee={FEE[a]} />}
    </div>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="m-0 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
