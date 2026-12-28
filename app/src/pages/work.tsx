// One piece of reviewed work. What it shows depends on who's looking: anyone
// can apply or take it on; the assigned contributor delivers, and claims the
// reward once it's accepted; the poster reads applications, assigns, reviews
// and refunds an unearned reward; the arbiter can overturn a rejection. Every
// button is gated by workActionError, which mirrors the circuit's asserts.
import { useMemo, useState, type ReactNode } from "react";
import { toHex } from "@midnightntwrk/midnight-js-utils";
import { generateSecretKey } from "nostr-tools/pure";
import { useWallet } from "@/hooks/use-wallet";
import { dateTime, night, short, span } from "~/lib/format";
import { workStatus } from "~/lib/items";
import { cleanDetails, cleanTitle, hadHiddenCharacters } from "~/lib/sanitize";
import {
  approve,
  assign,
  checkedPosterKey,
  claim,
  collect,
  endsAt,
  contributorPseudonym,
  makeApplication,
  openApplication,
  overturn,
  PLAN_MAX,
  readSubmission,
  refundWork,
  reject,
  release,
  reopen,
  submitWork,
  workActionError,
  WorkStatus,
  type OpenedApplication,
  type WorkAction,
  type WorkView,
} from "~/midnight/work-api";
import { href, type Route } from "~/router";
import { Address, Paid, Refund, usePayout } from "~/components/money";
import { useSession } from "~/session";
import { useTx } from "~/tx";
import { Countdown } from "~/components/countdown";
import { Loading } from "~/pages/board";
import { Amount, Button, Chip, CopyButton, Facts, Field, Input, LinkButton, Panel, Prose, StatusText, Textarea, Visibility } from "~/components/ui";
import { WalletGate } from "~/components/wallet-gate";
import { canBrowse } from "~/midnight/read-only";
import { ChatBox, contactId, contactPin, pinFor, useChannel, useInbox, whoIs, type Inbound } from "~/components/chat";
import { applicationEvent, contactKey, inboxTag } from "~/midnight/chat";
import { reachStore, send, type Reach } from "~/lib/relays";
import { useLocalSet, useLocalValue } from "~/hooks/use-local-value";
import { constantStore, promiseStore, useStore } from "~/lib/store";

export function WorkPage({ route }: { route: Extract<Route, { name: "work" }> }) {
  const { status } = useWallet();
  const { work, network, browsing } = useSession();

  if (status !== "connected" && !canBrowse(network)) return <Note text="Connect a wallet to see this work." action="Get set up" to={href({ name: "setup" })} />;
  if (work.address !== route.address) {
    return (
      <div className="flex flex-col items-start gap-4 py-16">
        <p className="m-0 text-lg text-muted">This work is on another board's reviewed-work contract, {short(route.address, 10, 8)}.</p>
        <Button onClick={() => work.setAddress(route.address)}>{browsing && status !== "connected" ? "Open that contract" : "Join that contract"}</Button>
      </div>
    );
  }
  if (!work.state) return <Loading what="Reading reviewed work from the indexer" error={work.joinError ?? work.stateError?.message ?? null} />;
  const v = work.views.find((w) => w.idHex === route.id);
  if (!v) return <Note text="There's no work with this ID on this contract." action="Back to the board" to={href({ name: "board" })} />;
  return <WorkDetail v={v} />;
}

function Note({ text, action, to }: { text: string; action: string; to: string }) {
  return (
    <div className="flex flex-col items-start gap-4 py-16">
      <p className="m-0 text-lg text-muted">{text}</p>
      <LinkButton href={to}>{action}</LinkButton>
    </div>
  );
}

const ACTION_LABELS: Record<WorkAction, string> = {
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

function WorkDetail({ v }: { v: WorkView }) {
  const { work, now, hidden, addressText } = useSession();
  const contract = work.contract;
  const title = cleanTitle(v.title) || "Untitled";
  const err = (a: WorkAction) => workActionError(a, work.state!, v, now);

  const role = v.mine ? "poster" : v.assignedToMe ? "contributor" : v.arbiterMe ? "arbiter" : "visitor";
  const s = workStatus(v, now);
  const t = v.terms;

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-muted">
        <a href={href(v.mine || v.assignedToMe ? { name: "mine" } : { name: "board" })} className="text-muted no-underline hover:text-fg">
          {v.mine || v.assignedToMe ? "My bounties" : "Bounties"}
        </a>
        <span aria-hidden="true">/</span>
        <span className="truncate text-fg-2">{title}</span>
      </nav>
      <div className="flex flex-wrap items-start gap-12">
        <article className="flex min-w-0 flex-[999_1_560px] flex-col gap-8">
          <header className="flex flex-col gap-3">
            <div className="flex gap-2">
              <Chip>Reviewed work</Chip>
              {v.mine && <Chip>Yours</Chip>}
              {v.assignedToMe && <Chip className="border-private/40 text-private">You're on it</Chip>}
              {v.arbiterMe && <Chip>You're the arbiter</Chip>}
            </div>
            <h1 className="m-0 text-[26px] leading-tight font-semibold tracking-tight sm:text-3xl">{title}</h1>
            <Prose text={cleanDetails(v.details) || "No description was given."} />
            {(hadHiddenCharacters(v.title) || hadHiddenCharacters(v.details)) && (
              <p className="m-0 text-[13px] text-warn">This listing had hidden characters (text direction or zero-width marks), removed here.</p>
            )}
          </header>

          {role === "poster" && <PosterActions v={v} />}
          {role === "contributor" && <ContributorActions v={v} />}
          {role === "arbiter" && v.status === WorkStatus.REJECTED && (
            <Section title="The contributor's work wasn't accepted">
              <p className="m-0 text-muted">
                You can overturn the rejection until <Countdown deadline={v.until} before="the appeal window ends, in" after="the appeal window ended" />. Then the
                contributor can claim the reward.
              </p>
              <div>
                <Act v={v} a="overturn" label="Overturn the rejection" call={() => overturn(contract!, v)} />
              </div>
            </Section>
          )}
          {role === "visitor" && <VisitorActions v={v} />}
          {role !== "poster" && contract && err("refund") === null && <WorkRefund v={v} mine={false} />}

          {err("reopen") === null && (
            <Section title={v.status === WorkStatus.ASSIGNED ? "The delivery window has run out" : "The appeal window has run out"}>
              <p className="m-0 text-muted">Anyone can reopen it, so someone else can take it on.</p>
              <div>
                <Act v={v} a="reopen" variant="ghost" label="Reopen it" call={() => reopen(contract!, v)} />
              </div>
            </Section>
          )}
        </article>

        <aside aria-label="Work details" className="flex max-w-[360px] min-w-0 flex-[1_1_300px] flex-col gap-6">
          <Panel className="px-5 py-2">
            <Facts
              rows={[
                ["Status", <StatusText {...s} />],
                ["Reward", <Amount value={night(v.reward)} />],
                ["Who works on it", t.firstToClaim ? "First to take it" : "The poster picks"],
                ["Time to deliver", span(t.deliveryWindow)],
                ["Time to review", span(t.reviewWindow)],
                ["Final deadline", dateTime(t.deadline)],
                ["Refunds go to", v.mine ? "You" : <Address tight text={addressText(v.refundTo)} />],
                ["Arbiter", t.hasArbiter ? `Yes, ${span(t.appealWindow)} to appeal` : "None"],
                [
                  "Work ID",
                  <span className="inline-flex items-center gap-1 font-mono text-[13px] whitespace-nowrap">
                    {short(v.idHex, 6, 4)}
                    <CopyButton text={v.idHex} label="Copy work ID" />
                  </span>,
                ],
              ]}
            />
          </Panel>
          <section className="flex flex-col gap-3">
            <h2 className="m-0 text-[15px] font-semibold">Who sees what</h2>
            <Visibility
              pub="The terms, the status, a fresh pseudonym for whoever is assigned, the poster's wallet address, and, once it's claimed, the wallet that was paid"
              priv="Who applied, what they told the poster, and the submitted link. Only the poster can read it"
            />
          </section>
          {!v.mine && (
            <div className="flex flex-col gap-1 text-sm">
              <Button variant="quiet" className="self-start" onClick={() => (hidden.set.has(v.idHex) ? hidden.remove(v.idHex) : hidden.add(v.idHex))}>
                {hidden.set.has(v.idHex) ? "Show it on my board again" : "Hide this from my board"}
              </Button>
              <span className="text-[13px] text-faint">Only in this browser. Anyone can post anything here.</span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

/** A button for one contract call, disabled with the circuit's reason when it would fail. */
function Act({ v, a, label, call, variant = "primary" }: { v: WorkView; a: WorkAction; label: string; call: () => Promise<unknown>; variant?: "primary" | "ghost" }) {
  const { work, now, run, deployment } = useSession();
  const e = work.state ? workActionError(a, work.state, v, now) : "Not loaded";
  const title = cleanTitle(v.title) || "Untitled";
  return (
    <Button
      size="lg"
      variant={variant}
      disabled={e !== null || deployment.busy !== null || !work.contract}
      busy={deployment.busy === ACTION_LABELS[a]}
      title={e ?? undefined}
      onClick={() => void run(ACTION_LABELS[a], title, call, { href: () => href({ name: "work", address: work.address!, id: v.idHex }) })}
    >
      {label}
    </Button>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="m-0 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** Anyone who isn't the poster or assigned: take it on, or apply for it. */
function VisitorActions({ v }: { v: WorkView }) {
  const { work, now } = useSession();
  const state = work.state!;
  if (v.status !== WorkStatus.OPEN) {
    return <Panel className="px-5 py-4 text-muted">{v.status === WorkStatus.PAID ? "Someone delivered it and was paid." : v.status === WorkStatus.REFUNDED ? "Nobody earned it in time, and the reward was refunded to the poster." : "Someone is working on it."}</Panel>;
  }
  // Past the final deadline: the refund above is all that's left to do.
  if (workActionError("refund", state, v, now) === null) return null;
  if (v.terms.firstToClaim) {
    const e = workActionError("claim", state, v, now);
    return (
      <WalletGate doing="take this work">
      <Section title="Take this work">
        <p className="m-0 text-muted">
          Taking it gives you {span(v.terms.deliveryWindow)} to deliver, and nobody else can take it meanwhile. The poster can release
          it before you submit, so check in with them if the description asks you to.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Act v={v} a="claim" label="Take this work" call={() => claim(work.contract!, v, now)} />
          {e && <span className="text-sm text-muted">{e}</span>}
        </div>
      </Section>
      </WalletGate>
    );
  }
  return (
    <WalletGate doing="apply">
      <ApplyForm v={v} />
    </WalletGate>
  );
}

function ApplyForm({ v }: { v: WorkView }) {
  const { work, network } = useSession();
  const applied = useLocalSet(`private-bounties-app:applied:${network}`);
  const [plan, setPlan] = useState("");
  const [name, setName] = useState("");
  const [links, setLinks] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const ps = work.ps;
  const tooLong = [...plan].length > PLAN_MAX;
  const mark = `${work.address}:${v.idHex}`;
  const sent = applied.set.has(mark) && !again;

  const apply = async () => {
    setFailed(null);
    if (!ps || !work.address || !work.state) return;
    setBusy(true);
    try {
      const pseudonym = contributorPseudonym(work.address, v.id, ps.sk);
      const posterPk = work.state.works.lookup(v.id).posterPk;
      const made = await makeApplication(v, posterPk, { pseudonym, plan, name, links: links.split(/[\n,]/) }, await contactKey(ps.sk, work.address, v.id));
      setCode(made);
      await send(applicationEvent(await inboxTag(work.address, v.id), made, generateSecretKey()));
      applied.add(mark);
      setAgain(false);
    } catch (err: unknown) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <Section title="You applied">
        <p className="m-0 text-muted">
          The poster sees your application on their page. If they pick you, this page shows it as yours to deliver. Talk to them
          here meanwhile: only the two of you can read it.
        </p>
        <PosterChat v={v} />
        <div className="flex flex-wrap items-center gap-4">
          <Button variant="quiet" onClick={() => setAgain(true)}>
            Send a new application
          </Button>
          {code && (
            <span className="flex items-center gap-1 text-sm text-muted">
              Or send it yourself as a code
              <CopyButton text={code} label="Copy application code" />
            </span>
          )}
        </div>
      </Section>
    );
  }

  return (
    <Section title="Apply">
      <p className="m-0 text-muted">
        The poster picks who works on it. Your application goes straight to them, encrypted so only they can read it, and opens a
        private chat with them. If they pick you, it shows up here as yours to deliver.
      </p>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (plan.trim() && !tooLong) void apply();
        }}
      >
        <Field id="plan" label="Your plan" aside={`${[...plan].length}/${PLAN_MAX}`}>
          <Textarea id="plan" rows={4} value={plan} onChange={(e) => setPlan(e.target.value)} placeholder="How you'd do it, and roughly when." />
        </Field>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
          <Field id="name" label="Name (optional)">
            <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="How the poster should know you" />
          </Field>
          <Field id="links" label="Links (optional)">
            <Input id="links" value={links} onChange={(e) => setLinks(e.target.value)} placeholder="GitHub, Discord, portfolio; comma-separated" />
          </Field>
        </div>
        <span className="text-[13px] text-muted">
          Only the poster sees your name and links, and only if you include them. Nothing about your application goes on chain.
        </span>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="lg" disabled={!plan.trim() || tooLong || !ps} busy={busy}>
            Send my application
          </Button>
          {again && (
            <Button variant="quiet" onClick={() => setAgain(false)}>
              Cancel
            </Button>
          )}
        </div>
        {failed && (
          <div className="flex flex-col gap-2">
            <p className="m-0 text-sm text-bad">{failed}</p>
            {code && (
              <span className="flex items-center gap-1 text-sm text-muted">
                You can still send it yourself as a code
                <CopyButton text={code} label="Copy application code" />
              </span>
            )}
          </div>
        )}
      </form>
    </Section>
  );
}

/** The applicant's or contributor's chat with the poster. In first-to-claim work, the first message also introduces them. */
function PosterChat({ v, introduce = false }: { v: WorkView; introduce?: boolean }) {
  const { work, network } = useSession();
  const introduced = useLocalSet(`private-bounties-app:introduced:${network}`);
  const ps = work.ps;
  const address = work.address;
  const mine = useStore(
    useMemo(() => (ps && address ? promiseStore(() => contactKey(ps.sk, address, v.id)) : constantStore<bigint | null>(null)), [ps, address, v.idHex]),
  );
  const posterPk = work.state ? work.state.works.lookup(v.id).posterPk : null;
  const ch = useChannel(mine, posterPk, v.id);
  if (!ch) return <span className="text-sm text-faint">Opening the chat…</span>;
  const mark = `${address}:${v.idHex}`;
  const intro =
    introduce && ps && address && posterPk && mine !== null && !introduced.set.has(mark)
      ? async () => {
          const pseudonym = contributorPseudonym(address, v.id, ps.sk);
          const code = await makeApplication(v, posterPk, { pseudonym, plan: "", name: "", links: [] }, mine);
          await send(applicationEvent(await inboxTag(address, v.id), code, generateSecretKey()));
          introduced.add(mark);
        }
      : undefined;
  return <ChatBox ch={ch} other="the poster" beforeSend={intro} />;
}

function ContributorActions({ v }: { v: WorkView }) {
  return (
    <>
      <ContributorSteps v={v} />
      <Section title="Messages">
        <p className="m-0 text-muted">With the poster, encrypted so only the two of you can read it.</p>
        <PosterChat v={v} introduce={v.terms.firstToClaim} />
      </Section>
    </>
  );
}

function ContributorSteps({ v }: { v: WorkView }) {
  const { work, now, nightAddress } = useSession();
  const payout = usePayout();
  const tx = useTx();
  const [link, setLink] = useState("");
  const bytes = new TextEncoder().encode(link.trim()).length;

  if (v.status === WorkStatus.ASSIGNED) {
    return (
      <Section title="Deliver">
        <p className="m-0 text-muted">
          It's yours: <Countdown deadline={endsAt(v)} before="deliver within" after="the delivery window ended" />.{v.notice !== null && " The poster cut this short: after that, anyone can reopen it."} Submit a link to the work. It's encrypted
          so only the poster can read it, and their review window starts when it lands.
        </p>
        {endsAt(v) > now && endsAt(v) - now < 600n && (
          <p role="alert" className="m-0 text-sm text-warn">
            Very little time is left. If your submission lands after the window ends, it doesn't count, but the poster may still be able to read the link.
          </p>
        )}
        <Field id="link" label="Link to the work" aside={`${bytes}/124 bytes`}>
          <Input id="link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://github.com/…/pull/42" />
        </Field>
        <div>
          <Act v={v} a="submit" label="Submit" call={() => submitWork(work.contract!, work.providers!, work.address!, v, link, () => tx.report("resending"))} />
        </div>
        {bytes > 124 && <p className="m-0 text-sm text-warn">That's too long: a link has to fit in 124 bytes.</p>}
      </Section>
    );
  }
  if (v.status === WorkStatus.SUBMITTED || v.status === WorkStatus.APPROVED) {
    const ready = workActionError("collect", work.state!, v, now) === null;
    const late = now >= v.until + work.state!.collectWindow;
    return (
      <Section title={late ? "Too late to claim" : v.status === WorkStatus.APPROVED ? "Your work was accepted" : ready ? "The review time is over" : "In review"}>
        <p className="m-0 text-muted">
          {late ? (
            "The time to claim the reward has passed, so it can only go back to the poster."
          ) : v.status === WorkStatus.APPROVED ? (
            "The poster accepted it, so the reward is yours."
          ) : ready ? (
            "The poster didn't answer in time, so the reward is yours."
          ) : (
            <>
              The poster has <Countdown deadline={v.until} before="" after="no time left" /> to accept or reject it. If they don't answer by {dateTime(v.until)}, you can claim the reward anyway.
            </>
          )}
        </p>
        <div>
          <Act v={v} a="collect" label={`Claim ${night(v.reward)} NIGHT`} call={() => payout(v.idHex, (to) => collect(work.contract!, v, to, () => tx.report("resending")))} />
        </div>
        {!late && <p className="m-0 text-sm text-muted">
          {ready ? (
            <>
              Goes to your connected wallet. {nightAddress && <Address text={nightAddress} />} The payment is public: anyone can see this address and the amount. Claim before{" "}
              {dateTime(v.until + work.state!.collectWindow)}, or it can be refunded to the poster.
            </>
          ) : (
            "Unlocks when the poster accepts your work."
          )}
        </p>}
      </Section>
    );
  }
  if (v.status === WorkStatus.REJECTED) {
    return (
      <Section title="Not accepted">
        <p className="m-0 text-muted">
          The arbiter can overturn the rejection until <Countdown deadline={v.until} before="the appeal ends, in" after="the appeal ended" />. If they do, you can
          claim the reward.
        </p>
      </Section>
    );
  }
  if (v.status === WorkStatus.PAID) return <Paid title="You were paid for this work" idHex={v.idHex} reward={v.reward} />;
  return <Panel className="px-5 py-4 text-fg-2">This work is closed, and the reward was refunded to the poster.</Panel>;
}

function WorkRefund({ v, mine }: { v: WorkView; mine: boolean }) {
  const { work } = useSession();
  const delivered = v.status === WorkStatus.SUBMITTED || v.status === WorkStatus.APPROVED;
  return (
    <Refund
      reward={v.reward}
      refundTo={v.refundTo}
      mine={mine}
      why={delivered ? "The contributor didn't claim the reward in time" : "The deadline passed and nobody earned it"}
      title={cleanTitle(v.title) || "Untitled"}
      disabled={!work.contract}
      onRefund={() => refundWork(work.contract!, v)}
    />
  );
}

function PosterActions({ v }: { v: WorkView }) {
  const { work, now, addressText } = useSession();
  const state = work.state!;
  const contract = work.contract!;
  const canRefund = workActionError("refund", state, v, now) === null;

  const taking = v.status === WorkStatus.OPEN && !v.terms.firstToClaim && workActionError("assign", state, v, now) === null;
  return (
    <>
      {taking ? <Applications v={v} /> : <PosterMessages v={v} />}
      {v.status === WorkStatus.OPEN && v.terms.firstToClaim && !canRefund && (
        <Section title="Waiting for someone to take it">
          <p className="m-0 text-muted">The first person to take it gets {span(v.terms.deliveryWindow)} to deliver.</p>
          <ShareLink v={v} />
        </Section>
      )}
      {v.status === WorkStatus.ASSIGNED && (
        <Section title="Someone is working on it">
          <p className="m-0 text-muted">
            Assigned to <span className="font-mono text-fg-2">{short(toHex(state.works.lookup(v.id).contributor), 6, 4)}</span>, a pseudonym for this bounty
            only. <Countdown deadline={endsAt(v)} before="They have" after="Their window ended" />
            {v.terms.firstToClaim && v.notice !== null && ". You gave notice: after that, anyone can reopen it."}
            {v.terms.firstToClaim && v.notice === null && ". If it's going nowhere you can cut it short: they keep at least " + span(state.slack) + " to deliver, then anyone can reopen it."}
          </p>
          {v.terms.firstToClaim && v.notice === null && (
            <div>
              <Act v={v} a="release" variant="ghost" label="Give notice" call={() => release(contract, v, state, now)} />
            </div>
          )}
        </Section>
      )}
      {v.status === WorkStatus.SUBMITTED && <Review v={v} />}
      {(v.status === WorkStatus.APPROVED || (v.status === WorkStatus.SUBMITTED && now >= v.until)) && !canRefund && (
        <Section title="Waiting for the contributor to claim the reward">
          <p className="m-0 text-muted">
            The payment to their wallet will be public. If they never claim it, it can be refunded to you after {dateTime(v.until + state.collectWindow)}.
          </p>
        </Section>
      )}
      {v.status === WorkStatus.REJECTED && (
        <Section title="You didn't accept it">
          <p className="m-0 text-muted">
            The arbiter can overturn it until <Countdown deadline={v.until} before="the appeal ends, in" after="the appeal ended" />. After that anyone can reopen it.
          </p>
        </Section>
      )}
      {canRefund && <WorkRefund v={v} mine />}
      {v.status === WorkStatus.REFUNDED && (
        <Panel className="px-5 py-4 text-muted">
          {night(v.reward)} NIGHT is back in the wallet you posted from. <Address text={addressText(v.refundTo)} />
        </Panel>
      )}
      {v.status === WorkStatus.PAID && <Panel tone="ok" className="px-5 py-4 text-fg-2">Delivered, and {night(v.reward)} NIGHT paid to the contributor.</Panel>}
    </>
  );
}

function ShareLink({ v }: { v: WorkView }) {
  const { work } = useSession();
  const link = `${window.location.origin}${window.location.pathname}${href({ name: "work", address: work.address!, id: v.idHex })}`;
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-muted">Link to share</span>
      <CopyButton text={link} label="Copy link to share" />
    </div>
  );
}

/** The poster's key for this bounty, checked against the one it was posted with. */
function usePosterKey(v: WorkView): bigint | null {
  const { work } = useSession();
  const { state, address } = work;
  const seed = work.ps?.posterSeed;
  return useStore(
    useMemo(
      () => (state && address && seed ? promiseStore(() => checkedPosterKey(state, address, v.id, seed)) : constantStore<bigint | null>(null)),
      // The bounty's poster key never changes once posted.
      [address, seed, v.idHex],
    ),
  );
}

/** Whether the relays that carry this bounty's applications can be reached. */
function useReachFor(v: WorkView): Reach {
  const { work } = useSession();
  const tag = useStore(useMemo(() => (work.address ? promiseStore(() => inboxTag(work.address!, v.id)) : constantStore<string | null>(null)), [work.address, v.idHex]));
  return useStore(useMemo(() => (tag ? reachStore(tag) : constantStore<Reach>("waiting")), [tag]));
}

function useInboxFor(v: WorkView): Inbound[] | null {
  const { work } = useSession();
  const tag = useStore(useMemo(() => (work.address ? promiseStore(() => inboxTag(work.address!, v.id)) : constantStore<string | null>(null)), [work.address, v.idHex]));
  return useInbox(tag, work.state, work.address, v, work.ps?.posterSeed);
}

/** Applications arrive here from the relays; a pasted code works too, when relays are down. */
function Applications({ v }: { v: WorkView }) {
  const { work } = useSession();
  const inbox = useInboxFor(v);
  const reach = useReachFor(v);
  const [code, setCode] = useState("");
  const [pasted, setPasted] = useState<OpenedApplication | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const open = async () => {
    setFailed(null);
    setPasted(null);
    if (!work.ps?.posterSeed) {
      setFailed("This browser's store has no key for this contract. Was it posted from another browser or wallet account?");
      return;
    }
    try {
      setPasted(await openApplication(work.state!, work.address!, v, work.ps.posterSeed, code));
    } catch (err: unknown) {
      setFailed(err instanceof Error ? err.message : String(err));
    }
  };

  const all = inbox ?? [];
  const extra = pasted && !all.some((a) => pinFor(a) === pinFor(pasted)) ? [{ ...pasted, at: Date.now() }] : [];

  return (
    <Section title="Applications">
      <p className="m-0 text-muted">
        Applications arrive here as people send them, readable only with this browser's key. Assigning gives them {span(v.terms.deliveryWindow)} to deliver.
      </p>
      {inbox === null || (all.length + extra.length === 0 && reach === "waiting") ? (
        <span className="text-sm text-faint">Checking for applications…</span>
      ) : all.length + extra.length === 0 && reach === "none" ? (
        <Panel className="flex flex-col gap-1 px-5 py-4 text-sm">
          <span className="font-medium text-warn">Can't reach the relays that carry applications</span>
          <span className="text-muted">There may be some waiting. This page keeps trying by itself.</span>
        </Panel>
      ) : all.length + extra.length === 0 ? (
        <Panel className="flex flex-col gap-1 px-5 py-4 text-sm">
          <span className="font-medium">No applications yet</span>
          <span className="text-muted">Share the link below. When someone applies, it shows up here.</span>
        </Panel>
      ) : (
        <div className="flex flex-col gap-4">
          {[...extra, ...all].map((a) => (
            <Contact key={`${toHex(a.pseudonym)}:${contactId(a.contact)}`} v={v} a={a} assignable />
          ))}
        </div>
      )}
      <ShareLink v={v} />
      <details className="text-sm">
        <summary className="cursor-pointer text-muted hover:text-fg">Someone sent you a code instead?</summary>
        <div className="mt-3 flex flex-wrap gap-2">
          <Input aria-label="Application code" className="flex-[1_1_320px] font-mono text-[12px]" placeholder="pbapp1.…" value={code} onChange={(e) => setCode(e.target.value)} />
          <Button size="lg" variant="ghost" disabled={!code.trim()} onClick={() => void open()}>
            Read it
          </Button>
        </div>
        {failed && <p className="m-0 mt-2 text-sm text-bad">{failed}</p>}
      </details>
    </Section>
  );
}

/** After assigning (or someone taking it): the conversations, with the contributor's first. */
function PosterMessages({ v }: { v: WorkView }) {
  const { work } = useSession();
  const inbox = useInboxFor(v);
  const assigned = v.status !== WorkStatus.OPEN ? toHex(work.state!.works.lookup(v.id).contributor) : null;
  const [pinned] = useLocalValue(contactPin(work.address, v.idHex));
  const who = (a: Inbound) => whoIs(a, inbox ?? [], assigned, pinned);
  const isContributor = (a: Inbound) => who(a) === "contributor";
  const unsure = (inbox ?? []).some((a) => who(a) === "unsure");
  const list = (inbox ?? []).filter((a) => who(a) !== "impostor").sort((a, b) => Number(isContributor(b)) - Number(isContributor(a)));
  if (inbox === null || list.length === 0) return null;
  return (
    <Section title="Messages">
      {unsure && <p className="m-0 text-sm text-warn">More than one person is writing as the contributor, and this browser can't tell which is real. Don't share anything private here.</p>}
      {list.map((a) => (
        <Contact key={`${toHex(a.pseudonym)}:${contactId(a.contact)}`} v={v} a={a} assignable={false} contributor={isContributor(a)} />
      ))}
    </Section>
  );
}

function Contact({ v, a, assignable, contributor = false }: { v: WorkView; a: Inbound; assignable: boolean; contributor?: boolean }) {
  const { work, now } = useSession();
  const b = usePosterKey(v);
  const ch = useChannel(b, a.contact, v.id);
  const [open, setOpen] = useState(contributor);
  const [, pin] = useLocalValue(contactPin(work.address, v.idHex));
  const intro = v.terms.firstToClaim;
  return (
    <Panel tone={contributor ? "navy" : "plain"} className="flex flex-col gap-3 px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <span className="font-medium">
          {cleanTitle(a.name) || (intro ? "The person who took it" : "No name given")}
          {contributor && <span className="ml-2 text-[13px] font-normal text-private">{intro ? "Working on it" : "Assigned"}</span>}
        </span>
        <span className="font-mono text-[12px] text-faint">{short(toHex(a.pseudonym), 6, 4)}</span>
      </div>
      {intro && <span className="text-[13px] text-warn">They say they took it on. The chain can't confirm who did, so don't share anything you wouldn't tell that person.</span>}
      {a.links.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {a.links.map((l, i) => (
            <li key={i}>
              <SafeLink text={l} />
            </li>
          ))}
        </ul>
      )}
      {a.plan && <Prose text={cleanDetails(a.plan)} />}
      {!intro && <span className="text-[13px] text-faint">The name and links are what they wrote; nothing here checks them.</span>}
      <div className="flex flex-wrap items-center gap-3">
        {assignable && <Act v={v} a="assign" label="Assign them" call={() => {
              pin(pinFor(a)); // first, in case the tab closes before the call returns
              return assign(work.contract!, v, a.pseudonym, now);
            }} />}
        <Button variant="ghost" onClick={() => setOpen(!open)}>
          {open ? "Hide chat" : "Chat"}
        </Button>
      </div>
      {open && (ch ? <ChatBox ch={ch} other={contributor ? "the contributor" : "this applicant"} /> : <span className="text-sm text-faint">Opening the chat…</span>)}
    </Panel>
  );
}

function Review({ v }: { v: WorkView }) {
  const { work, now } = useSession();
  const [link, setLink] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const inWindow = now < v.until;

  const read = async () => {
    setFailed(null);
    if (!work.ps?.posterSeed) {
      setFailed("This browser's store has no key for this contract.");
      return;
    }
    try {
      setLink(await readSubmission(work.state!, work.address!, v.id, work.ps.posterSeed));
    } catch (err: unknown) {
      setFailed(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Section title={inWindow ? "Review the submission" : "The review window has passed"}>
      <p className="m-0 text-muted">
        {inWindow ? (
          <>
            <Countdown deadline={v.until} before="You have" after="" /> to accept or reject it. If you do nothing, the contributor can claim the {night(v.reward)} NIGHT without you.
          </>
        ) : (
          "You didn't review it in time, so the contributor can claim the reward."
        )}
      </p>
      {link === null ? (
        <div>
          <Button variant="ghost" size="lg" onClick={() => void read()}>
            Decrypt the link
          </Button>
        </div>
      ) : (
        <Panel tone="navy" className="flex flex-col gap-2 px-5 py-4">
          <span className="text-[13px] text-private">Decrypted in this browser. Only you can read it.</span>
          <SafeLink text={link} />
        </Panel>
      )}
      {failed && <p className="m-0 text-sm text-bad">{failed}</p>}
      {inWindow && (
        <div className="flex flex-wrap gap-3">
          <Act v={v} a="approve" label="Accept the work" call={() => approve(work.contract!, v)} />
          <Act v={v} a="reject" variant="ghost" label={v.terms.hasArbiter ? "Reject (the arbiter can overturn it)" : "Reject and reopen it"} call={() => reject(work.contract!, v, now)} />
        </div>
      )}
    </Section>
  );
}

/** Text from someone else: a link only when it's plainly http(s), and never sent our page as referrer. */
function SafeLink({ text }: { text: string }) {
  const clean = cleanTitle(text);
  let url: URL | null = null;
  try {
    url = new URL(clean);
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return <span className="font-mono text-sm break-all">{clean}</span>;
  return (
    <a href={url.toString()} target="_blank" rel="noreferrer noopener" className="font-mono text-sm break-all text-link">
      {clean}
    </a>
  );
}
