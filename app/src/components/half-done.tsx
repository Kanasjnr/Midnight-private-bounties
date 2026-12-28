// A solve takes two transactions about 15 minutes apart. The wait lives in the
// tab, so a reload ends it. This remembers that the first one landed and when
// the second can be sent, and says how to finish. Never the answer itself.
import { useSession } from "~/session";
import { useLocalSet } from "~/hooks/use-local-value";
import { clockTime, span } from "~/lib/format";
import { Panel } from "~/components/ui";

/** When this account's commitment to bounty `idHex` can be used, in Unix seconds, or null. `marks` holds "<id>:<time>". */
export function committedAt(marks: ReadonlySet<string>, idHex: string): bigint | null {
  for (const m of marks) {
    const [id, at] = m.split(":");
    if (id === idHex && at && /^\d+$/.test(at)) return BigInt(at);
  }
  return null;
}

export function useHalfDone(idHex: string) {
  const { network, nightAddress } = useSession();
  // By account: another one in this browser hasn't committed to anything.
  const marks = useLocalSet(`private-bounties-app:committed:${network}:${nightAddress ?? "none"}`);
  return {
    at: committedAt(marks.set, idHex),
    mark: (usableAt: bigint) => {
      if (nightAddress !== null) marks.add(`${idHex}:${usableAt}`);
    },
  };
}

export function HalfDone({ at, now, answer }: { at: bigint; now: bigint; answer: string }) {
  // The app leaves 20 seconds for block time running behind (commitTo).
  const ready = at + 20n;
  const wait = ready - now;
  return (
    <Panel className="flex flex-col gap-1 px-5 py-4">
      <span role="status" className="font-medium">
        {wait > 0n ? `Your answer is half done. You can finish from ${clockTime(ready)}, in ${span(wait)}` : "Your answer is half done. Finish submitting it now"}
      </span>
      <span className="text-sm text-muted">
        You've already committed to it. {answer} and press "Prove and submit"
        {wait > 0n ? "; the app waits until then, so keep this tab open." : "."} It takes one more approval.
      </span>
    </Panel>
  );
}
