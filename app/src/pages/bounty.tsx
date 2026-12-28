// One bounty. The solver's view checks the answer in the browser as it's
// typed, then proves and submits it in one transaction. The poster's view
// decrypts the delivered answer here, or refunds the reward after the deadline.
import { useState, type ReactNode } from "react";
import { useWallet } from "@/hooks/use-wallet";
import { pureCircuits } from "@/midnight/contract";
import { useMidnightProviders } from "@/providers/midnight-providers";
import { COMMIT_LANDING,
  actionError,
  encodeAnswer,
  readAnswer,
  refund,
  Status,
  submitAnswer,
  type BountyView,
} from "@/midnight/private-bounties-api";
import { statusOf } from "~/lib/board";
import { ago, dateTime, night, short, span } from "~/lib/format";
import { cleanDetails, cleanTitle, hadHiddenCharacters } from "~/lib/sanitize";
import { href, type Route } from "~/router";
import { useTx } from "~/tx";
import { useSession } from "~/session";
import { useDraftField } from "~/lib/drafts";
import { answerProgress } from "~/lib/progress";
import { Cost } from "~/components/cost";
import { ProgressLine } from "~/components/progress";
import { Remind } from "~/components/remind";
import { HalfDone, useHalfDone } from "~/components/half-done";
import { Loading } from "~/pages/board";
import { TemplateBounty } from "~/pages/template-bounty";
import { canBrowse } from "~/midnight/read-only";
import { Address, Paid, Refund, usePayout } from "~/components/money";
import { WalletGate } from "~/components/wallet-gate";
import { Countdown } from "~/components/countdown";
import { Amount, Button, Chip, CopyButton, cx, Dot, Facts, LinkButton, Panel, StatusText, Textarea, Visibility, Prose } from "~/components/ui";

export function BountyPage({ route }: { route: Extract<Route, { name: "bounty" }> }) {
  const { status } = useWallet();
  const { deployment, state, views, templates, boardAddress, browsing, network, openBoard } = useSession();

  if (status !== "connected" && !canBrowse(network)) {
    return <Elsewhere text="Connect a wallet to see this bounty." action="Get set up" href={href({ name: "setup" })} />;
  }
  // A factor or signed-record bounty: same route, the template's own contract.
  const slot = Object.values(templates).find((t) => t.address === route.address);
  if (slot) {
    if (!slot.state) return <Loading what="Loading the bounty" error={slot.joinError ?? slot.stateError?.message ?? null} />;
    const v = slot.views.find((x) => x.idHex === route.id);
    if (!v) return <Elsewhere text="There's no bounty with this ID on this board." action="Back to the board" href={href({ name: "board" })} />;
    return <TemplateBounty slot={slot} v={v} />;
  }
  if (boardAddress !== route.address) {
    return (
      <Elsewhere
        text={`This bounty is on another board, ${short(route.address, 10, 8)}.`}
        action={browsing && status !== "connected" ? "Open that board" : "Join that board"}
        onClick={() => openBoard({ verified: route.address, work: null, factor: null, signed: null })}
        busy={deployment.busy === "joining"}
        error={deployment.error}
      />
    );
  }
  if (!state) return <Loading what="Loading the bounty" error={deployment.error} />;
  const b = views.find((v) => v.idHex === route.id);
  if (!b) return <Elsewhere text="There's no bounty with this ID on this board." action="Back to the board" href={href({ name: "board" })} />;
  return b.mine ? <PosterView b={b} /> : <SolverView b={b} />;
}

function Elsewhere({ text, action, href: to, onClick, busy, error }: { text: string; action: string; href?: string; onClick?: () => void; busy?: boolean; error?: string | null }) {
  return (
    <div className="flex flex-col items-start gap-4 py-16">
      <p className="m-0 text-lg text-muted">{text}</p>
      {to ? <LinkButton href={to}>{action}</LinkButton> : <Button onClick={onClick} busy={busy}>{action}</Button>}
      {error && <p className="m-0 text-sm text-bad">{error}</p>}
    </div>
  );
}

function Layout({ b, crumb, children, aside }: { b: BountyView; crumb: Route; children: ReactNode; aside: ReactNode }) {
  const title = cleanTitle(b.title) || "Untitled";
  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-muted">
        <a href={href(crumb)} className="text-muted no-underline hover:text-fg">
          {crumb.name === "mine" ? "My bounties" : "Bounties"}
        </a>
        <span aria-hidden="true">/</span>
        <span className="truncate text-fg-2">{title}</span>
      </nav>
      <div className="flex flex-wrap items-start gap-12">
        <article className="flex min-w-0 flex-[999_1_560px] flex-col gap-8">{children}</article>
        <aside aria-label="Bounty details" className="flex max-w-[360px] min-w-0 flex-[1_1_300px] flex-col gap-6">
          {aside}
        </aside>
      </div>
    </div>
  );
}

function Heading({ b, mine }: { b: BountyView; mine?: boolean }) {
  const hidden = hadHiddenCharacters(b.title) || hadHiddenCharacters(b.details);
  return (
    <header className="flex flex-col gap-3">
      {mine && (
        <div>
          <Chip>Yours</Chip>
        </div>
      )}
      <h1 className="m-0 text-[26px] leading-tight font-semibold tracking-tight sm:text-3xl">{cleanTitle(b.title) || "Untitled"}</h1>
      <Prose text={cleanDetails(b.details) || "No question was given."} />
      {hidden && <p className="m-0 text-[13px] text-warn">This listing had hidden characters (text direction or zero-width marks), removed here.</p>}
    </header>
  );
}

function Details({ b, extra }: { b: BountyView; extra?: [ReactNode, ReactNode][] }) {
  const { now } = useSession();
  const s = statusOf(b, now);
  return (
    <Panel className="px-5 py-2">
      <Facts
        rows={[
          ["Status", <StatusText {...s} />],
          ["Reward", <Amount value={night(b.reward)} />],
          [
            b.status === Status.OPEN ? (now < b.deadline ? "Ends" : "Ended") : "Deadline",
            <span className="flex flex-col items-end">
              <span>{b.status === Status.OPEN ? <Countdown deadline={b.deadline} bare /> : dateTime(b.deadline)}</span>
              {b.status === Status.OPEN && <span className="text-[13px] text-faint">{dateTime(b.deadline)}</span>}
            </span>,
          ],
          ...(b.postedAt !== null ? ([["Posted", ago(b.postedAt, now)]] as [ReactNode, ReactNode][]) : []),
          ["Kind", "Secret answer"],
          ...(extra ?? []),
          [
            "Bounty ID",
            <span className="inline-flex items-center gap-1 font-mono text-[13px] whitespace-nowrap">
              {short(b.idHex, 6, 4)}
              <CopyButton text={b.idHex} label="Copy bounty ID" />
            </span>,
          ],
        ]}
      />
    </Panel>
  );
}

function SolverView({ b }: { b: BountyView }) {
  const { state, addressText, deployment, boardAddress: address, now, run, solvedHere, hidden, draft } = useSession();
  const payout = usePayout();
  const { proving } = useMidnightProviders();
  const tx = useTx();
  const half = useHalfDone(b.idHex);
  const d = draft(`solve:${b.idHex}`);
  const [answer, setAnswer] = useDraftField(d, "answer", "");
  const { contract, providers, busy } = deployment;
  if (!state || !address) return null;

  const text = answer.trim();
  const err = actionError("submit", state, b, now, answer);
  const closed = b.status !== Status.OPEN || now >= b.deadline;
  const solvedByMe = solvedHere.set.has(b.idHex);
  const title = cleanTitle(b.title) || "Untitled";

  const check: { tone: "ok" | "warn" | "muted"; text: string } =
    err === null
      ? { tone: "ok", text: "Matches. Checked in your browser, nothing sent yet" }
      : text === ""
        ? { tone: "muted", text: "Checked in your browser as you type" }
        : err === "Wrong answer"
          ? { tone: "warn", text: "Not a match. Nothing is proved or sent until it matches" }
          : { tone: "warn", text: err };

  const submit = async () => {
    if (!contract || !providers) return;
    const ok = await run("Submitting answer", title, () => payout(b.idHex, (to) => submitAnswer(contract, providers, address, b.id, answer, to, (at) => {
      half.mark(at);
      tx.report("waiting", Number(at + 20n) * 1000);
    }, () => tx.report("resending"))), {
      href: () => href({ name: "bounty", address, id: b.idHex }),
    });
    if (ok) {
      solvedHere.add(b.idHex);
      d.clear();
    }
  };

  return (
    <Layout
      b={b}
      crumb={{ name: "board" }}
      aside={
        <>
          <Details b={b} extra={[["Refunds go to", <Address tight text={addressText(b.refundTo)} />]]} />
          <section aria-labelledby="vis" className="flex flex-col gap-3">
            <h2 id="vis" className="m-0 text-[15px] font-semibold">
              When you solve it
            </h2>
            <Visibility
              pub="That it was solved, your wallet address, the amount, and your answer as ciphertext"
              priv="Your answer. Only the poster can decrypt it"
            />
          </section>
          <div className="flex flex-col gap-1 text-sm">
            {hidden.set.has(b.idHex) ? (
              <Button variant="quiet" className="self-start" onClick={() => hidden.remove(b.idHex)}>
                Show it on my board again
              </Button>
            ) : (
              <Button variant="quiet" className="self-start" onClick={() => hidden.add(b.idHex)}>
                Hide this bounty from my board
              </Button>
            )}
            <span className="text-[13px] text-faint">Only in this browser. Anyone can post anything here.</span>
          </div>
        </>
      }
    >
      <Heading b={b} />
      <ProgressLine p={answerProgress({ ...b, read: false, readyAt: half.at === null || solvedByMe ? null : half.at + 20n }, now)} />
      <section aria-labelledby="checked" className="flex flex-col gap-2">
        <h2 id="checked" className="m-0 text-lg font-semibold">
          How your answer is checked
        </h2>
        <p className="m-0 text-muted">
          The poster published a hash of the right answer. Your browser compares your answer with it first. Your machine then makes
          a zero-knowledge proof that it matches, and the contract checks the proof, never the answer. In the same transaction,
          your answer is stored encrypted to the poster and the reward goes straight to your wallet.
        </p>
      </section>

      {solvedByMe && b.status === Status.SOLVED ? (
        <Paid title="You solved it" idHex={b.idHex} reward={b.reward}>
          There's nothing to claim.
        </Paid>
      ) : closed ? (
        <Panel className="px-5 py-4 text-muted">
          {b.status === Status.SOLVED ? "Someone already solved this one." : b.status === Status.REFUNDED ? "Nobody solved it, and the reward was refunded to the poster." : "The deadline has passed, so it can't be solved any more."}
        </Panel>
      ) : (
        <WalletGate doing="solve it">
        <section aria-labelledby="answer-label" className="flex flex-col gap-3">
          {half.at !== null && busy === null && <HalfDone at={half.at} now={now} answer={answer ? "Your answer is still here. Check it" : "Type the same answer again"} />}
          <div className={cx("flex flex-col rounded-lg border bg-surface", err === null ? "border-ok-line" : "border-line")}>
            <label id="answer-label" htmlFor="answer" className="px-4 pt-3 text-sm font-medium">
              Your answer
            </label>
            <Textarea
              id="answer"
              rows={3}
              placeholder="Type your answer"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              className="min-h-21 border-0 bg-transparent px-4 pt-2 text-base hover:border-0 focus:border-0"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft px-4 py-3">
              <span role="status" className={cx("inline-flex items-center gap-2 text-sm", check.tone === "ok" ? "text-ok" : check.tone === "warn" ? "text-warn" : "text-muted")}>
                <Dot tone={check.tone === "ok" ? "ok" : check.tone === "warn" ? "warn" : "muted"} />
                {check.text}
              </span>
              <Button disabled={err !== null || busy !== null || !contract} busy={busy === "Submitting answer"} onClick={() => void submit()}>
                Submit answer
              </Button>
            </div>
          </div>
          {proving.mode === "wallet" && (
            <p className="m-0 text-sm text-warn">
              Your wallet is set to make the proof, so it sees your answer. <a href={href({ name: "settings" })} className="text-link">Make proofs on this computer</a> to keep it here.
            </p>
          )}
          <p className="m-0 text-sm text-faint">
            Two approvals in your wallet, about {span(state.commitDelay + COMMIT_LANDING)} apart, so nobody can copy your answer. If it's right,
            the {night(b.reward)} NIGHT goes to your wallet with the second one. Keep this tab open. You don't need any NIGHT.
          </p>
          <p className="m-0 text-sm text-warn">
            The first right answer to land wins. Someone else can still get there before your second approval, and then you've paid the fees for nothing.
          </p>
          <Cost fee="solve" />
        </section>
        </WalletGate>
      )}
      {b.status === Status.OPEN && now >= b.deadline && contract && (
        <Refund reward={b.reward} refundTo={b.refundTo} mine={false} title={title} disabled={actionError("refund", state, b, now) !== null} onRefund={() => refund(contract, b.id)} />
      )}
    </Layout>
  );
}

function PosterView({ b }: { b: BountyView }) {
  const { state, addressText, deployment, now, ps, read } = useSession();
  const { contract, address } = deployment;
  const [plain, setPlain] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (!state || !address) return null;
  const title = cleanTitle(b.title) || "Untitled";
  const expired = b.status === Status.OPEN && now >= b.deadline;
  const refundErr = actionError("refund", state, b, now);
  const decryptErr = actionError("decrypt", state, b, now);
  const link = `${window.location.origin}${window.location.pathname}${href({ name: "bounty", address, id: b.idHex })}`;

  const decrypt = async () => {
    setFailed(null);
    if (!ps?.posterSeed) {
      setFailed("This browser has no key for this board. Was it posted from another browser or wallet account?");
      return;
    }
    try {
      const text = await readAnswer(state, address, b.id, ps.posterSeed);
      setPlain(text);
      read.add(b.idHex);
    } catch (err: unknown) {
      setFailed(err instanceof Error ? err.message : String(err));
    }
  };

  // Re-check the decrypted answer against the hash the bounty was posted with.
  let matches: boolean | null = null;
  if (plain !== null) {
    try {
      matches = pureCircuits.checkAnswer(encodeAnswer(plain), b.target);
    } catch {
      matches = false;
    }
  }

  return (
    <Layout
      b={b}
      crumb={{ name: "mine" }}
      aside={
        <>
          <Details b={b} extra={[["Listed", "On the public board"]]} />
          <section aria-labelledby="key-title" className="flex flex-col gap-2 rounded-lg border border-line p-4 text-sm">
            <h2 id="key-title" className="m-0 text-[15px] font-semibold">
              Key for this bounty
            </h2>
            <span className="text-muted">
              Kept in this browser. It's what lets you read the answer, so clearing this site's data, or losing the passphrase, loses
              it. You don't need it for a refund.
            </span>
          </section>
        </>
      }
    >
      <Heading b={b} mine />
      <ProgressLine p={answerProgress({ ...b, read: read.set.has(b.idHex), readyAt: null }, now)} />

      {b.status === Status.SOLVED && (
        <section aria-labelledby="ans" className="flex flex-col gap-3">
          <h2 id="ans" className="m-0 text-lg font-semibold">
            The answer
          </h2>
          {plain === null ? (
            <Panel className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
              <span className="text-sm text-muted">Someone solved it and was paid. Their answer is on chain, encrypted to you.</span>
              <Button disabled={decryptErr !== null} onClick={() => void decrypt()}>
                Open the answer
              </Button>
            </Panel>
          ) : (
            <Panel tone="navy" className="flex flex-col gap-3 px-5 py-4">
              <span className="text-[13px] text-private">Opened in this browser. Only you can read it.</span>
              <p className="m-0 font-mono text-lg break-words whitespace-pre-wrap">{plain}</p>
              <span className={cx("inline-flex items-center gap-2 text-sm", matches ? "text-ok" : "text-warn")}>
                <Dot tone={matches ? "ok" : "warn"} />
                {matches ? "Matches the hash you published" : "Doesn't match the published hash"}
              </span>
              <div className="flex gap-2">
                <CopyButton text={plain} label="Copy answer" />
              </div>
            </Panel>
          )}
          {failed && <p className="m-0 text-sm text-bad">{failed}</p>}
        </section>
      )}

      {expired && <Refund reward={b.reward} refundTo={b.refundTo} mine title={title} disabled={refundErr !== null || !contract} onRefund={() => refund(contract!, b.id)} />}

      {b.status === Status.OPEN && !expired && (
        <section aria-labelledby="wt" className="flex flex-col gap-3">
          <h2 id="wt" className="m-0 text-lg font-semibold">
            Waiting for answers
          </h2>
          <p className="m-0 text-muted">
            The reward is locked in the contract until someone solves it or the deadline passes, in {span(b.deadline - now)}. You can't
            cancel early. If nobody solves it, the refund appears here.
          </p>
          <Remind id={b.idHex} at={b.deadline} title={`Bounty ends: ${title}`} />
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted">Link to share</span>
            <CopyButton text={link} label="Copy link to share" />
          </div>
        </section>
      )}

      {b.status === Status.REFUNDED && (
        <Panel className="px-5 py-4 text-muted">{night(b.reward)} NIGHT is back in the wallet you posted from. <Address text={addressText(b.refundTo)} /></Panel>
      )}
    </Layout>
  );
}
