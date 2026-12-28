import { Check } from "lucide-react";
import type { Progress } from "~/lib/progress";
import { cx } from "~/components/ui";

/** The steps a bounty goes through, where it is, and whose move it is. */
export function ProgressLine({ p }: { p: Progress }) {
  return (
    <section aria-label="Progress" className="flex flex-col gap-3 rounded-lg border border-line bg-surface px-5 py-4">
      <span role="status" className={cx("font-medium", !p.yours && "text-fg-2")}>
        {p.turn}
      </span>
      <ol className="m-0 flex list-none gap-1.5 p-0">
        {p.steps.map((s, i) => {
          const done = i < p.at;
          const on = i === p.at;
          return (
            <li key={s} aria-current={on ? "step" : undefined} className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span aria-hidden="true" className={cx("h-1 rounded-full", done ? "bg-fg" : on ? "bg-private" : "bg-chip")} />
              {/* On a phone only the current step is named, so the names don't squeeze. */}
              <span className={cx("items-center gap-1 text-[13px]", on ? "flex font-medium text-fg" : "hidden text-faint sm:flex")}>
                {done && <Check aria-hidden="true" className="size-3 shrink-0" />}
                {s}
                <span className="sr-only">{done ? " (done)" : ""}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
