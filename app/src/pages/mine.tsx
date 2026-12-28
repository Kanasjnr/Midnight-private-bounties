import { useWallet } from "@/hooks/use-wallet";
import { useMidnightProviders } from "@/providers/midnight-providers";
import { mineGroup, type BoardItem, type Need } from "~/lib/items";
import { night } from "~/lib/format";
import { href } from "~/router";
import { useSession } from "~/session";
import { BountyTable } from "~/components/bounty-table";
import { Loading } from "~/pages/board";
import { Amount, LinkButton } from "~/components/ui";

// What has a clock running on it first.
const ORDER: Record<Need, number> = { review: 0, overturn: 1, deliver: 2, finish: 3, collect: 4, read: 5, reopen: 6, refund: 7 };
const byNeed = (a: BoardItem, b: BoardItem) => (a.needs ? ORDER[a.needs] : 9) - (b.needs ? ORDER[b.needs] : 9);
/** What ends soonest first. */
const byClock = (a: BoardItem, b: BoardItem) => Number(("to" in a.clock ? a.clock.to : a.deadline) - ("to" in b.clock ? b.clock.to : b.deadline));

export function MinePage() {
  const { status } = useWallet();
  const { locked } = useMidnightProviders();
  const { deployment, state, items, now } = useSession();

  if (status !== "connected" || locked || !deployment.address) {
    return (
      <div className="flex flex-col items-start gap-4 py-16">
        <h1 className="m-0 text-[28px] font-semibold tracking-tight">My bounties</h1>
        <p className="m-0 text-lg text-muted">Connect your wallet and enter your passphrase to see the bounties you posted or work on.</p>
        <LinkButton href={href({ name: "setup" })}>Get set up</LinkButton>
      </div>
    );
  }
  if (!state) return <Loading what="Loading bounties" error={deployment.error} />;

  const group = (g: "turn" | "waiting" | "finished") => items.filter((b) => mineGroup(b) === g);
  const turn = group("turn").sort((a, b) => byNeed(a, b) || byClock(a, b));
  const waiting = group("waiting").sort(byClock);
  const finished = group("finished").sort((a, b) => -byClock(a, b));
  const earned = items.filter((b) => b.earnedHere).reduce((a, b) => a + (b.reward ?? 0n), 0n);

  return (
    <div className="flex flex-col gap-10">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="flex max-w-[640px] flex-col gap-2">
          <h1 className="m-0 text-[36px] leading-tight font-semibold tracking-[-0.02em]">My bounties</h1>
          <p className="m-0 text-muted">
            Everything this account posted, applied for, works on or solved on this board, in this browser. Earned so far: <Amount value={night(earned)} />
          </p>
        </div>
        <LinkButton href={href({ name: "post" })}>Post a bounty</LinkButton>
      </header>
      <Group id="turn" title="Your turn" about="Each of these waits for something from you." rows={turn} now={now} empty="Nothing needs you right now." />
      <Group id="waiting" title="Waiting" about="On someone else, or on the clock." rows={waiting} now={now} empty="Nothing in progress. Post a bounty, or find one on the board." />
      <Group id="finished" title="Finished" rows={finished} now={now} empty="Nothing finished yet." />
    </div>
  );
}

function Group({ id, title, about, rows, now, empty }: { id: string; title: string; about?: string; rows: BoardItem[]; now: bigint; empty: string }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id={id} className="m-0 text-xl font-semibold">
          {title} <span className="text-sm font-normal text-faint tabular">{rows.length}</span>
        </h2>
        {about && <span className="text-sm text-muted">{about}</span>}
      </div>
      <BountyTable rows={rows} now={now} empty={empty} />
    </section>
  );
}
