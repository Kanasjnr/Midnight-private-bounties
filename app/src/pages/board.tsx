import { useMemo, useState, type ReactNode } from "react";
import { Eye, Lock, Search } from "lucide-react";
import { useWallet } from "@/hooks/use-wallet";
import { NETWORK_IDS } from "@/providers/wallet-context";
import { useMidnightProviders } from "@/providers/midnight-providers";
import { duplicates } from "~/lib/board";
import { filterItems, itemTotals, type Kind, type Need } from "~/lib/items";
import { night, short, networkName } from "~/lib/format";
import { href, type Route } from "~/router";
import { useSession } from "~/session";
import { useProofServer } from "~/hooks/use-proof-server";
import { BountyTable } from "~/components/bounty-table";
import { Amount, Button, CopyButton, cx, Dot, LinkButton, Panel } from "~/components/ui";
import { useCanAct } from "~/components/wallet-gate";
import { canBrowse } from "~/midnight/read-only";
import { boardCode, inviteLink, nameFrom, parseBoardCode, type BoardCode } from "~/lib/board-code";

export function BoardPage() {
  const { status } = useWallet();
  const { deployment, state, stateError, boardAddress, browsing, network } = useSession();

  // With no wallet, a board can still be read where the network has a public indexer.
  if (!boardAddress || (browsing && status !== "connected" && !canBrowse(network))) return <Welcome />;
  const error = deployment.error ?? stateError?.message ?? null;
  if (!state) return <Loading what={error ? null : "Loading bounties"} error={error} />;
  return <Board key={boardAddress} address={boardAddress} />;
}

/** A shared board link (`#/board/<network>/<code>`): opens the board, read-only until a wallet joins it. */
export function OpenBoardPage({ route }: { route: Extract<Route, { name: "open-board" }> }) {
  const { status, setRequestedNetworkId } = useWallet();
  const { network, boardAddress, openBoard, deployment, work, templates } = useSession();
  const invited = parseBoardCode(route.code);
  if (!invited || !(NETWORK_IDS as readonly string[]).includes(route.network)) return <Loading what={null} error="That board link is broken. Ask whoever shared it for the board code." />;
  // The same board, sent again after its owner added a kind of bounty, is still worth opening.
  const known = boardAddress === invited.verified && network === route.network;
  const code = known ? withKnown(invited, { work: work.address, factor: templates.factor.address, signed: templates.signed.address }) : invited;
  if (known && code.work === work.address && code.factor === templates.factor.address && code.signed === templates.signed.address) return <BoardPage />;
  const elsewhere = route.network !== network;
  const name = nameFrom(route.label && encodeURIComponent(route.label));
  return (
    <div className="flex flex-col items-start gap-4 py-16">
      <h1 className="m-0 text-[36px] leading-tight font-semibold tracking-[-0.02em]">{known ? "This board has more now" : "Open this board?"}</h1>
      <p className="m-0 max-w-[560px] text-muted">
        {name ? (
          <>
            Whoever made this link calls it <strong className="font-medium text-fg">{name}</strong>. It's board{" "}
          </>
        ) : (
          "Board "
        )}
        <span className="font-mono text-fg-2">{short(code.verified, 10, 8)}</span> on {networkName(route.network)}.
        {known ? " This link adds kinds of bounty that your browser doesn't show yet." : boardAddress && !elsewhere ? " It replaces the board you have open now." : ""}
        {elsewhere && status === "connected" ? ` Your wallet is on ${networkName(network)}: switch it to ${networkName(route.network)} and reconnect to open it.` : ""}
      </p>
      {/* Switching the network first: each network keeps its own board addresses. */}
      {elsewhere ? (
        status !== "connected" && (
          <Button size="lg" onClick={() => setRequestedNetworkId(route.network as Parameters<typeof setRequestedNetworkId>[0])}>
            Switch to {networkName(route.network)}
          </Button>
        )
      ) : (
        <Button size="lg" busy={deployment.busy === "joining"} onClick={() => openBoard(code, route.label)}>
          {known ? "Add them" : "Open the board"}
        </Button>
      )}
    </div>
  );
}

/** An invite to a board that's open already, keeping what this browser knows and the invite leaves out. */
const withKnown = (code: BoardCode, known: Omit<BoardCode, "verified">): BoardCode => ({
  verified: code.verified,
  work: code.work ?? known.work,
  factor: code.factor ?? known.factor,
  signed: code.signed ?? known.signed,
});

const NEED_TEXT: Record<Need, [string, string]> = {
  read: ["an answer to read", "answers to read"],
  refund: ["a refund ready", "refunds ready"],
  review: ["a submission to review", "submissions to review"],
  deliver: ["work to deliver", "pieces of work to deliver"],
  collect: ["a reward to claim", "rewards to claim"],
  finish: ["an answer to finish sending", "answers to finish sending"],
  overturn: ["an appeal to decide", "appeals to decide"],
  reopen: ["work to reopen", "pieces of work to reopen"],
};

function BrowsingNote() {
  const { status } = useWallet();
  const { locked } = useMidnightProviders();
  const what = status !== "connected" ? "Connect a wallet" : locked ? "Enter your passphrase" : "Join this board";
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-surface px-4 py-2.5 text-sm">
      <Eye aria-hidden="true" className="size-4 text-faint" />
      <span className="text-muted">You're browsing read-only.</span>
      <a href={href({ name: "setup" })} className="font-medium text-link no-underline hover:text-link-hover">
        {what} to post, solve or apply →
      </a>
    </div>
  );
}

function Board({ address }: { address: string }) {
  const { items, now, hidden, work, network, boardName } = useSession();
  const canAct = useCanAct();
  const [kind, setKind] = useState<Kind | "all">("all");
  const [phase, setPhase] = useState<"active" | "done">("active");
  const [sort, setSort] = useState<"newest" | "reward" | "ending">("newest");
  const [query, setQuery] = useState("");
  const [showHidden, setShowHidden] = useState(false);

  const t = itemTotals(items);
  const copies = useMemo(() => duplicates(items), [items]);
  const noneHidden = useMemo(() => new Set<string>(), []);
  const rows = filterItems(items, { kind, phase, query, sort }, showHidden ? noneHidden : hidden.set);
  const inPhase = items.filter((b) => b.active === (phase === "active") && !hidden.set.has(b.idHex));
  const hiddenHere = items.filter((b) => hidden.set.has(b.idHex) && b.active === (phase === "active")).length;
  const count = (k: Kind | "all") => inPhase.filter((b) => k === "all" || b.kind === k).length;

  const needCounts = new Map<Need, number>();
  for (const b of items) if (b.needs) needCounts.set(b.needs, (needCounts.get(b.needs) ?? 0) + 1);
  const needs = [...needCounts].map(([n, c]) => (c === 1 ? NEED_TEXT[n][0] : `${c} ${NEED_TEXT[n][1]}`));
  const sumOf = (f: (b: (typeof items)[number]) => boolean) => items.filter(f).reduce((a, b) => a + (b.reward ?? 0n), 0n);

  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-end justify-between gap-x-12 gap-y-6">
        <div className="flex max-w-[640px] flex-col gap-2">
          <h1 className="m-0 text-[36px] leading-tight font-semibold tracking-[-0.02em]">{boardName ?? "Bounties"}</h1>
          <p className="m-0 text-base text-muted">
            Work you can take on and deliver, and questions a proof can check. Every reward is held by the contract and paid in NIGHT,
            straight to your wallet.
          </p>
        </div>
        <dl aria-label="Board totals" className="m-0 grid grid-cols-3 rounded-lg border border-line">
          <Stat label="In escrow" value={<Amount value={night(t.inEscrow)} />} />
          <Stat label="Active" value={<span className="tabular font-medium">{t.active}</span>} border />
          <Stat label="Paid out" value={<Amount value={night(t.paidOut)} />} border />
        </dl>
      </header>

      {!canAct && <BrowsingNote />}

      {needs.length > 0 && (
        <Panel tone="navy" className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4.5 py-3.5">
          <Dot tone="private" />
          <span role="status" className="flex-[1_1_320px]">
            {needs.length === 1 ? "One thing needs you: " : "A few things need you: "}
            <strong className="font-medium">{needs.length === 1 ? needs[0] : `${needs.slice(0, -1).join(", ")} and ${needs[needs.length - 1]}`}</strong>.
          </span>
          <a href={href({ name: "mine" })} className="font-medium text-link no-underline hover:text-link-hover">
            Open my bounties
          </a>
        </Panel>
      )}

      <div className="flex flex-wrap items-start gap-8">
        <section aria-label="Bounties" className="flex min-w-0 flex-[999_1_660px] flex-col gap-4">
          <div role="group" aria-label="Kind" className="flex gap-6 border-b border-line">
            {([["all", "All"], ["work", "Reviewed work"], ["answer", "Verified answers"]] as const).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={cx(
                  "-mb-px inline-flex h-11 items-center gap-1.5 border-b-2 text-[15px] font-medium transition-colors",
                  kind === k ? "border-fg text-fg" : "border-transparent text-muted hover:text-fg",
                )}
              >
                {label} <span className="text-xs font-normal text-faint tabular">{count(k)}</span>
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex h-9 flex-[1_1_260px] items-center gap-2 rounded-full border border-line-strong bg-surface px-3.5 text-faint transition-[border-color,box-shadow] hover:border-line-hover focus-within:border-focus focus-within:ring-3 focus-within:ring-focus/15">
              <Search aria-hidden="true" className="size-4" />
              <span className="sr-only">Search bounties</span>
              <input
                type="search"
                placeholder="Search titles and descriptions"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-full min-w-0 flex-1 border-0 bg-transparent text-sm text-fg outline-none"
              />
            </label>
            <label className="flex h-9 items-center gap-2 rounded-full border border-line-strong px-3.5 text-sm text-muted transition-colors hover:border-line-hover">
              Status
              <select value={phase} onChange={(e) => setPhase(e.target.value as "active" | "done")} className="border-0 bg-transparent text-fg outline-none">
                <option value="active">Active</option>
                <option value="done">Done</option>
              </select>
            </label>
            <label className="flex h-9 items-center gap-2 rounded-full border border-line-strong px-3.5 text-sm text-muted transition-colors hover:border-line-hover">
              Sort
              <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="border-0 bg-transparent text-fg outline-none">
                <option value="newest">Newest</option>
                <option value="reward">Highest reward</option>
                <option value="ending">Ending soon</option>
              </select>
            </label>
          </div>

          <BountyTable
            rows={rows}
            now={now}
            copies={copies}
            empty={query ? "No bounties match that search." : phase === "active" ? "Nothing active right now." : "Nothing finished yet."}
            footer={
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-[13px] text-faint">
                <span>
                  {rows.length} here, live from {networkName(network)}
                  {!work.address && " · this board has no reviewed work yet"}
                </span>
                {hiddenHere > 0 && (
                  <button type="button" onClick={() => setShowHidden(!showHidden)} className="text-link hover:text-link-hover">
                    {showHidden ? "Leave out hidden ones" : `Show ${hiddenHere} you hid`}
                  </button>
                )}
              </div>
            }
          />
        </section>

        <aside className="flex max-w-[320px] min-w-0 flex-[1_1_280px] flex-col gap-7">
          {canAct && <section aria-labelledby="you-title" className="flex flex-col gap-1">
            <h2 id="you-title" className="m-0 mb-2 text-[15px] font-semibold">
              You
            </h2>
            <dl className="m-0 grid grid-cols-[minmax(0,1fr)_auto] border-t border-line-soft text-sm">
              <SideRow label="Working on" value={String(items.filter((b) => b.working && b.escrowed).length)} />
              <SideRow label="To review" value={String(needCounts.get("review") ?? 0)} />
              <SideRow label="Answers to read" value={String(needCounts.get("read") ?? 0)} />
              <SideRow label="Refund ready" value={`${night(sumOf((b) => b.needs === "refund"))} NIGHT`} />
              <SideRow label="Earned here" value={`${night(sumOf((b) => b.earnedHere))} NIGHT`} last />
            </dl>
            <a href={href({ name: "mine" })} className="mt-1.5 text-sm font-medium text-link no-underline hover:text-link-hover">
              My bounties
            </a>
          </section>}
          {canAct && <ProvingCard />}
          <BoardCard address={address} />
        </aside>
      </div>

      <TwoKinds />
      <WhatTheChainSees />
    </div>
  );
}

function TwoKinds() {
  return (
    <section aria-labelledby="kinds-title" className="flex flex-col gap-5 border-t border-line pt-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <h2 id="kinds-title" className="m-0 text-2xl font-semibold tracking-tight">
            Two kinds of bounty
          </h2>
          <p className="m-0 text-muted">Pick by who decides the work is done.</p>
        </div>
        <a href={href({ name: "post" })} className="font-medium text-link no-underline hover:text-link-hover">
          Post a bounty
        </a>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-4">
        <KindCard to={{ name: "post-work" }} title="Reviewed work" foot="Building, writing, design, events, community work">
          Someone takes it or you pick an applicant, they deliver within a window, and you approve before they're paid. If you
          don't review in time, they're paid anyway.
        </KindCard>
        <KindCard to={{ name: "post-answer" }} title="Verified answer" foot="Puzzles, crypto challenges, verified data">
          A zero-knowledge proof checks the answer and pays the solver in the same transaction. Only you can read the answer.
        </KindCard>
      </div>
    </section>
  );
}

export function KindCard({ to, title, foot, children }: { to: Route; title: string; foot: string; children: ReactNode }) {
  return (
    <a href={href(to)} className="group flex flex-col gap-2.5 rounded-lg border border-line bg-surface p-5.5 text-inherit no-underline transition-colors hover:border-line-hover hover:bg-raised">
      <span className="text-[17px] font-semibold">{title}</span>
      <span className="text-muted">{children}</span>
      <span className="mt-auto border-t border-line-soft pt-3 text-[13px] text-faint">{foot}</span>
    </a>
  );
}

function Stat({ label, value, border = false }: { label: string; value: ReactNode; border?: boolean }) {
  return (
    <div className={cx("flex flex-col gap-0.5 px-5 py-3", border && "border-l border-line")}>
      <dt className="text-[13px] text-faint">{label}</dt>
      <dd className="m-0 text-xl">{value}</dd>
    </div>
  );
}

function SideRow({ label, value, last = false }: { label: string; value: string; last?: boolean }) {
  return (
    <>
      <dt className={cx("py-2 text-muted", !last && "border-b border-line-soft")}>{label}</dt>
      <dd className={cx("m-0 py-2 text-right tabular", !last && "border-b border-line-soft")}>{value}</dd>
    </>
  );
}

export function ProvingCard() {
  const { proving } = useMidnightProviders();
  const local = proving.mode === "local";
  const server = useProofServer(local ? proving.proofServerUrl : null);
  return (
    <section aria-labelledby="prover-title" className="flex flex-col gap-2 rounded-lg border border-line p-4">
      <h2 id="prover-title" className="m-0 text-[15px] font-semibold">
        Where proofs are made
      </h2>
      <span className="inline-flex items-center gap-2 text-sm">
        <Dot tone={!local ? "warn" : server.status === "ready" ? "ok" : server.status === "checking" ? "muted" : "bad"} />
        {!local
          ? "Your wallet makes the proofs"
          : server.status === "ready"
            ? "The privacy helper is running"
            : server.status === "checking"
              ? "Checking the privacy helper"
              : "The privacy helper isn't running"}
      </span>
      <span className="text-[13px] text-muted">
        {local
          ? "On this computer, so your answers and keys never leave it."
          : "The wallet, and any service it proves with, sees your answers and keys."}
      </span>
      <a href={href({ name: "settings" })} className="text-sm font-medium text-link no-underline hover:text-link-hover">
        Change this
      </a>
    </section>
  );
}

function BoardCard({ address }: { address: string }) {
  const { work, templates, network, boardName } = useSession();
  const code = boardCode(address, work.address, templates.factor.address, templates.signed.address);
  const link = inviteLink(network, code, boardName);
  return (
    <section aria-labelledby="board-title" className="flex flex-col gap-2 rounded-lg border border-line p-4">
      <h2 id="board-title" className="m-0 text-[15px] font-semibold">
        This board
      </h2>
      <span className="flex items-center gap-1 font-mono text-[13px] text-fg-2">
        {short(code, 10, 8)}
        <CopyButton text={code} label="Copy the board code" />
      </span>
      <span className="flex items-center gap-1 text-[13px] text-muted">
        Or share a link anyone can open, even without a wallet
        <CopyButton text={link} label="Copy the board link" />
      </span>
      <a href={href({ name: "settings" })} className="text-sm font-medium text-link no-underline hover:text-link-hover">
        Board settings
      </a>
    </section>
  );
}

export function WhatTheChainSees() {
  const pub = ["The bounty: title, question, reward, deadline", "A hash of the right answer", "The wallets that posted it and got paid, and the amount", "The answer, as ciphertext only the poster can open"];
  const priv = ["The answer itself", "The work people deliver", "Who applied, and what you say to each other", "Your wallet's keys and this browser's secrets"];
  return (
    <section aria-labelledby="chain-sees" className="grid gap-x-12 gap-y-8 border-t border-line pt-10 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="flex max-w-[380px] flex-col gap-2.5">
        <h2 id="chain-sees" className="m-0 text-xl font-semibold">
          What the chain sees
        </h2>
        <p className="m-0 text-muted">
          Rewards are locked up front and paid by the contract, so nobody has to trust a promise to pay. Payments are in NIGHT, so
          wallets and amounts are public. The answers and the work are not.
        </p>
        <a
          href="https://github.com/Kanasjnr/Midnight-private-bounties/blob/main/ARCHITECTURE.md#14-privacy-model"
          target="_blank"
          rel="noreferrer"
          className="text-sm font-medium text-link no-underline hover:text-link-hover"
        >
          Read the design →
        </a>
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        <div className="flex flex-col gap-3">
          <span className="text-xs font-medium tracking-wide text-faint uppercase">On chain, for anyone</span>
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0 text-fg-2">
            {pub.map((t) => (
              <li key={t} className="flex gap-2.5">
                <Eye aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-faint" />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col gap-3">
          <span className="text-xs font-medium tracking-wide text-private uppercase">Never on chain</span>
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0 text-fg-2">
            {priv.map((t) => (
              <li key={t} className="flex gap-2.5">
                <Lock aria-hidden="true" className="mt-1 size-3.5 shrink-0 text-private" />
                {t}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** Before a wallet, store and board are ready: what the app is, and how to start. */
function Welcome() {
  const { status } = useWallet();
  const { locked } = useMidnightProviders();
  const { deployment } = useSession();
  const next = status !== "connected" ? "Connect a wallet" : locked ? "Enter your passphrase" : deployment.busy === "joining" ? null : "Choose a board";
  return (
    <div className="flex flex-col gap-16">
      <header className="flex max-w-[680px] flex-col gap-5 pt-8 sm:pt-14">
        <span className="inline-flex w-fit items-center gap-2 rounded-full border border-line px-2.5 py-0.5 text-[13px] text-muted">
          <Lock aria-hidden="true" className="size-3 text-private" />
          Private answers, on Midnight
        </span>
        <h1 className="m-0 text-[34px] leading-[1.1] font-semibold tracking-tight sm:text-[44px]">Bounties that pay when the proof checks out</h1>
        <p className="m-0 text-[17px] text-muted">
          Post work or a question with a reward. The contract holds the money and pays out only when the work is accepted or the
          answer is proved right. The answer itself stays between the two of you.
        </p>
        <div className="flex flex-wrap items-center gap-4 pt-2">
          {next ? <LinkButton href={href({ name: "setup" })} size="lg">{next}</LinkButton> : <span className="text-muted">Joining the board…</span>}
          <span className="text-sm text-faint">Setup takes a few minutes the first time.</span>
        </div>
        {deployment.error && <p className="m-0 text-sm text-bad">{deployment.error}</p>}
      </header>
      <WhatTheChainSees />
    </div>
  );
}

export function Loading({ what, error }: { what: string | null; error?: string | null }) {
  return (
    <div className="flex flex-col items-start gap-3 py-16">
      {what && (
        <span className="inline-flex items-center gap-3 text-muted">
          <Dot tone="private" className="animate-pulse" />
          {what}
        </span>
      )}
      {error && <p className="m-0 text-sm text-bad">{error}</p>}
      {error && (
        <LinkButton href={href({ name: "setup" })} variant="ghost">
          Go to setup
        </LinkButton>
      )}
    </div>
  );
}
