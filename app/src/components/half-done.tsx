// A solve takes two transactions about 15 minutes apart. The wait lives in the
// tab, so a reload ends it. This remembers that the first one landed and when
// the second can be sent, and says how to finish. Never the answer itself.
import { useSession } from "~/session";
import { clockTime, span } from "~/lib/format";
import { committedAt } from "~/lib/items";
import { Panel } from "~/components/ui";

export { committedAt };

export function useHalfDone(idHex: string) {
  const { nightAddress, committed } = useSession();
  return {
    at: committedAt(committed.set, idHex),
    mark: (usableAt: bigint) => {
      if (nightAddress !== null) committed.add(`${idHex}:${usableAt}`);
    },
  };
}

export function HalfDone({ at, now, answer }: { at: bigint; now: bigint; /** What to do about the answer, such as "Type the same answer again". */ answer: string }) {
  // The app leaves 20 seconds for block time running behind (commitTo).
  const ready = at + 20n;
  const wait = ready - now;
  return (
    <Panel className="flex flex-col gap-1 px-5 py-4">
      <span role="status" className="font-medium">
        {wait > 0n ? `Your answer is half done. You can finish from ${clockTime(ready)}, in ${span(wait)}` : "Your answer is half done. Finish submitting it now"}
      </span>
      <span className="text-sm text-muted">
        You've already committed to it. {answer} and press "Submit answer"
        {wait > 0n ? "; the app waits until then, so keep this tab open." : "."} It takes one more approval.
      </span>
    </Panel>
  );
}
