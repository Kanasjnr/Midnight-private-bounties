// One piece of reviewed work. What it shows depends on who's looking: anyone
// can apply or take it on; the assigned contributor delivers, and claims the
// reward once it's accepted; the poster reads applications, assigns, reviews
// and refunds an unearned reward; the arbiter can overturn a rejection. Every
// button is gated by workActionError, which mirrors the circuit's asserts.
import { useMemo, useState } from "react";
import { generateSecretKey } from "nostr-tools/pure";
import { useWallet } from "@/hooks/use-wallet";
import { useDraftField, useFields } from "~/lib/drafts";
import { dateTime, night, short, span } from "~/lib/format";
import { workStatus } from "~/lib/items";
import { webLink } from "~/lib/links";
import { workProgress } from "~/lib/progress";
import { send } from "~/lib/relays";
import { cleanDetails, cleanTitle, hadHiddenCharacters } from "~/lib/sanitize";
import { constantStore, settledStore, useStore, type Settled } from "~/lib/store";
import { applicationEvent, contactKey, inboxTag } from "~/midnight/chat";
import { canBrowse } from "~/midnight/read-only";
import {
  approve,
  claim,
  collect,
  contributorPseudonym,
  endsAt,
  landedWork,
  makeApplication,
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
  type WorkAction,
  type WorkView,
} from "~/midnight/work-api";
import { href, type Route } from "~/router";
import { useSession } from "~/session";
import { useTx } from "~/tx";
import { contactId } from "~/components/chat";
import { Countdown } from "~/components/countdown";
import { Address, Paid, Refund, usePayout } from "~/components/money";
import { ProgressLine } from "~/components/progress";
import { Remember } from "~/components/remember";
import { Remind } from "~/components/remind";
import { Amount, Button, Chip, CopyButton, Facts, Field, Input, LinkButton, Panel, Prose, StatusText, Textarea, Visibility } from "~/components/ui";
import { useCanAct, WalletGate } from "~/components/wallet-gate";
import { Act, Section } from "~/components/work-act";
import { Appeal, Applications, ArbiterTalk, introduce, PosterArbiterChat, PosterChat, PosterMessages, REASON_MAX, SafeLink, sendReason, ShareLink, UnsentReason, useContributorChannel, useMarks } from "~/components/work-talk";
import { Loading } from "~/pages/board";

export function WorkPage({ route }: { route: Extract<Route, { name: "work" }> }) {
  const { status } = useWallet();
  const { work, network, browsing } = useSession();

  if (status !== "connected" && !canBrowse(network)) return <Note text="Connect a wallet to see this work." action="Get set up" to={href({ name: "setup" })} />;
  if (work.address !== route.address) {
    return (
      <div className="flex flex-col items-start gap-4 py-16">
        <p className="m-0 text-lg text-muted">This work is on another board, {short(route.address, 10, 8)}.</p>
        <Button onClick={() => work.setAddress(route.address)}>{browsing && status !== "connected" ? "Open that board" : "Join that board"}</Button>
      </div>
    );
  }
  if (!work.state) return <Loading what="Loading the work" error={work.joinError ?? work.stateError?.message ?? null} />;
  const v = work.views.find((w) => w.idHex === route.id);
  if (!v) return <Note text="There's no work with this ID on this board." action="Back to the board" to={href({ name: "board" })} />;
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
        <a href={href(role !== "visitor" ? { name: "mine" } : { name: "board" })} className="text-muted no-underline hover:text-fg">
          {role !== "visitor" ? "My bounties" : "Bounties"}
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

          <ProgressLine p={workProgress(v, now)} />

          {role === "poster" && <PosterActions v={v} />}
          {role === "contributor" && <ContributorActions v={v} />}
          {role === "arbiter" && <ArbiterActions v={v} />}
          {role === "visitor" && <VisitorActions v={v} />}
          {role !== "poster" && contract && err("refund") === null && <WorkRefund v={v} mine={false} />}

          {contract && err("reopen") === null && (
            <Section title={v.status === WorkStatus.ASSIGNED ? "The time to deliver has run out" : "The time to appeal has run out"}>
              <p className="m-0 text-muted">Anyone can reopen it, so someone else can take it on.</p>
              <Act v={v} a="reopen" variant="ghost" label="Reopen it" call={() => reopen(contract, v)} />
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
              priv={`Who applied, what they told the poster, and the delivered link. Only the poster can read it${t.hasArbiter ? ", and the arbiter if the contributor asks them to step in" : ""}`}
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

/** What this browser remembers of the work this account delivered. The link is sealed with its keys. */
function useDelivered(v: WorkView) {
  const { draft, work } = useSession();
  const d = draft(`sent:${work.address}:${v.idHex}`);
  const f = useFields(d);
  return {
    link: f.link ?? "",
    /** Delivered in the latest turn they had at it, not an earlier one. */
    delivered: f.link !== undefined && f.link !== "" && f.until === f.seen,
    /** Notes which turn is on, by when it's due. */
    turn: () => {
      const until = String(v.until);
      if (v.status === WorkStatus.ASSIGNED && f.seen !== until) d.set({ seen: until });
    },
    sent: (link: string, until: bigint) => d.set({ link, until: String(until), seen: String(until) }),
  };
}

function NoArbiter({ v }: { v: WorkView }) {
  if (v.terms.hasArbiter) return null;
  return (
    <p className="m-0 text-sm text-warn">
      This work has no arbiter. The poster can read what you deliver and still say no, and then you aren't paid and can't appeal. Take it on
      if you trust them, or ask them about it first.
    </p>
  );
}

/** Anyone who isn't the poster or assigned now: take it, apply for it, or see what became of their try. */
function VisitorActions({ v }: { v: WorkView }) {
  const { work, now, applied, worked } = useSession();
  const canAct = useCanAct();
  const introduced = useMarks("introduced");
  const state = work.state!;
  const mark = `${work.address}:${v.idHex}`;
  const had = worked.set.has(mark);
  const did = canAct && (had || applied.set.has(mark));
  const messages = did && (
    <Section title="Messages">
      <p className="m-0 text-muted">With the poster, encrypted so only the two of you can read it.</p>
      <PosterChat v={v} />
    </Section>
  );
  const lost = canAct && had && <LostWork v={v} />;
  if (v.status !== WorkStatus.OPEN) {
    const text =
      v.status === WorkStatus.PAID
        ? "Someone else delivered it and was paid."
        : v.status === WorkStatus.REFUNDED
          ? "Nobody earned it in time, and the reward was refunded to the poster."
          : did && !had
            ? "The poster picked someone else this time. If it's reopened, you can be picked then."
            : "Someone is working on it.";
    return (
      <>
        {lost}
        <Panel className="px-5 py-4 text-muted">{text}</Panel>
        {messages}
      </>
    );
  }
  // Past the final deadline: the refund above is all that's left to do.
  if (workActionError("refund", state, v, now) === null) return <>{lost}{messages}</>;
  if (v.terms.firstToClaim) {
    const take = async () => {
      const out = await claim(work.contract!, v, now);
      // Lets the poster write to them. If no relay takes it, their first message does the same.
      const ps = work.ps;
      if (ps && work.address) void introduce(v, work.address, ps.sk, state.works.lookup(v.id).posterPk).then(() => introduced.add(mark), () => {});
      return out;
    };
    return (
      <>
        {lost}
        <WalletGate doing="take this work">
          <Section title={had ? "Take it again" : "Take this work"}>
            <p className="m-0 text-muted">
              Taking it gives you {span(v.terms.deliveryWindow)} to deliver, and nobody else can take it meanwhile. The poster can cut that
              short with notice, so check in with them if the description asks you to.
            </p>
            <NoArbiter v={v} />
            <Act v={v} a="claim" label="Take this work" call={take} onDone={() => worked.add(mark)} />
          </Section>
        </WalletGate>
        {messages}
      </>
    );
  }
  return (
    <>
      {lost}
      <WalletGate doing="apply">
        <ApplyForm v={v} had={had} />
      </WalletGate>
      {messages}
    </>
  );
}

/** They had it, and don't any more. The chain clears who had it, so this is from what this browser saw. */
function LostWork({ v }: { v: WorkView }) {
  const { link, delivered } = useDelivered(v);
  return (
    <Panel tone="warn" className="flex flex-col gap-2 px-5 py-4">
      <span className="text-lg font-semibold">{delivered ? "Your work wasn't accepted" : "This work isn't yours any more"}</span>
      <span className="text-fg-2">
        {delivered
          ? "You delivered it, and the poster didn't accept it, so the reward wasn't paid. If they gave a reason, it's in your messages below."
          : "Your time to deliver ran out, and it was reopened for others."}
      </span>
      {delivered && (
        <span className="flex flex-wrap items-baseline gap-2 text-sm text-muted">
          You sent <SafeLink text={link} />
        </span>
      )}
    </Panel>
  );
}

function ApplyForm({ v, had }: { v: WorkView; had: boolean }) {
  const { work, applied, draft } = useSession();
  const d = draft(`apply:${work.address}:${v.idHex}`);
  const [plan, setPlan] = useDraftField(d, "plan", "");
  const [name, setName] = useDraftField(d, "name", "");
  const [links, setLinks] = useDraftField(d, "links", "");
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
      d.clear();
    } catch (err: unknown) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <Section title={had ? "Try again?" : "You applied"}>
        <p className="m-0 text-muted">
          {had
            ? "It's open again, so the poster can pick you or someone else. You can send a new plan."
            : "The poster sees your application on their page. If they pick you, this page shows it as yours to deliver."}
        </p>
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
        private chat with them. Applying is free.
      </p>
      <NoArbiter v={v} />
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
          {!plan.trim() && <span className="text-sm text-muted">Write your plan first</span>}
          {again && (
            <Button variant="quiet" onClick={() => setAgain(false)}>
              Cancel
            </Button>
          )}
        </div>
        {failed && (
          <div role="alert" className="flex flex-col gap-2">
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

function ContributorActions({ v }: { v: WorkView }) {
  const { work, worked } = useSession();
  const { link, turn } = useDelivered(v);
  const mark = `${work.address}:${v.idHex}`;
  return (
    <>
      <Remember
        note={() => {
          if (!worked.set.has(mark)) worked.add(mark);
          turn();
        }}
      />
      <ContributorSteps v={v} />
      {v.status === WorkStatus.REJECTED && (
        <Section title="Ask the arbiter">
          <Appeal key={link} v={v} sentLink={link} />
        </Section>
      )}
      <Section title="Messages">
        <p className="m-0 text-muted">With the poster, encrypted so only the two of you can read it.</p>
        <PosterChat v={v} />
      </Section>
    </>
  );
}

function YouSent({ link }: { link: string }) {
  if (!link) return null;
  return (
    <span className="flex flex-wrap items-baseline gap-2 text-sm text-muted">
      You delivered <SafeLink text={link} />
    </span>
  );
}

function ContributorSteps({ v }: { v: WorkView }) {
  const { work, now, nightAddress, draft } = useSession();
  const payout = usePayout();
  const tx = useTx();
  const d = draft(`deliver:${work.address}:${v.idHex}`);
  const [link, setLink] = useDraftField(d, "link", "");
  const mine = useDelivered(v);
  const bytes = new TextEncoder().encode(link.trim()).length;
  const title = cleanTitle(v.title) || "Untitled";

  if (v.status === WorkStatus.ASSIGNED) {
    const problem = !link.trim() ? "Add the link first" : bytes > 124 ? "That's too long: a link has to fit in 124 bytes" : webLink(link) === null ? "It has to be a full link, starting with https://" : null;
    return (
      <Section title="Deliver">
        <p className="m-0 text-muted">
          It's yours: <Countdown deadline={endsAt(v)} before="deliver within" after="the time to deliver ended" />.{v.notice !== null && " The poster cut this short: after that, anyone can reopen it."} Send
          a link to the work. It's encrypted so only the poster can read it, and their review time starts when it lands.
        </p>
        <Remind id={v.idHex} at={endsAt(v)} title={`Deliver: ${title}`} />
        {endsAt(v) > now && endsAt(v) - now < 600n && (
          <p role="alert" className="m-0 text-sm text-warn">
            Very little time is left. If your work lands after the time ends, it doesn't count, but the poster may still be able to read the link.
          </p>
        )}
        <Field id="link" label="Link to the work" aside={`${bytes}/124 bytes`}>
          <Input id="link" type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://github.com/…/pull/42" />
        </Field>
        <p className="m-0 text-sm text-muted">Check that it opens for someone who isn't signed in as you. You can't change it after you send it.</p>
        <NoArbiter v={v} />
        <Act
          v={v}
          a="submit"
          label="Deliver the work"
          missing={problem}
          call={() => submitWork(work.contract!, work.providers!, work.address!, v, link, () => tx.report("resending"))}
          onDone={() => {
            mine.sent(link.trim(), v.until);
            d.clear();
          }}
        />
      </Section>
    );
  }
  if (v.status === WorkStatus.SUBMITTED || v.status === WorkStatus.APPROVED) {
    const ready = workActionError("collect", work.state!, v, now) === null;
    const claimBy = v.until + work.state!.collectWindow;
    const late = now >= claimBy;
    return (
      <Section title={late ? "Too late to claim" : v.status === WorkStatus.APPROVED ? "Your work was accepted" : ready ? "The review time is over" : "In review"}>
        <p className="m-0 text-muted">
          {late ? (
            "The time to claim the reward has passed, so it can only go back to the poster."
          ) : v.status === WorkStatus.APPROVED ? (
            "The reward is yours to claim."
          ) : ready ? (
            "The poster didn't answer in time, so the reward is yours to claim."
          ) : (
            <>
              The poster has <Countdown deadline={v.until} before="" after="no time left" /> to accept or reject it. If they don't answer by {dateTime(v.until)}, you can claim the reward anyway.
            </>
          )}
        </p>
        <YouSent link={mine.link} />
        {ready ? (
          <>
            <Act v={v} a="collect" label={`Claim ${night(v.reward)} NIGHT`} call={() => payout(v.idHex, (to) => collect(work.contract!, v, to, () => tx.report("resending")))} />
            <p className="m-0 text-sm text-muted">
              Goes to your connected wallet. {nightAddress && <Address text={nightAddress} />} The payment is public: anyone can see this address and the amount. Claim before {dateTime(claimBy)}, or it can
              be refunded to the poster.
            </p>
            <Remind id={v.idHex} at={claimBy} title={`Last day to claim the reward: ${title}`} />
          </>
        ) : (
          !late && <Remind id={v.idHex} at={v.until} title={`Claim the reward: ${title}`} />
        )}
      </Section>
    );
  }
  if (v.status === WorkStatus.REJECTED) {
    return (
      <Section title="Your work wasn't accepted">
        <p className="m-0 text-muted">
          If the poster gave a reason, it's in your messages below. The arbiter can overturn this until <Countdown deadline={v.until} before="the appeal ends, in" after="the appeal ended" />. If they do, you
          can claim the reward.
        </p>
        <YouSent link={mine.link} />
      </Section>
    );
  }
  if (v.status === WorkStatus.PAID) return <Paid title="You were paid for this work" idHex={v.idHex} reward={v.reward} />;
  return <Panel className="px-5 py-4 text-fg-2">This work is closed, and the reward was refunded to the poster.</Panel>;
}

function ArbiterActions({ v }: { v: WorkView }) {
  const { work, now } = useSession();
  const [sure, setSure] = useState(false);
  if (v.status !== WorkStatus.REJECTED) {
    return (
      <Panel className="px-5 py-4 text-muted">
        {v.status === WorkStatus.PAID || v.status === WorkStatus.REFUNDED ? "This one is closed." : v.status === WorkStatus.APPROVED ? "The work is accepted, so there's nothing left for you to decide." : "You're the arbiter here. There's nothing to decide unless the poster rejects someone's work: you'll see it here and in the bell."}
      </Panel>
    );
  }
  return (
    <>
      <Section title="The poster rejected this work">
        <p className="m-0 text-muted">
          You can overturn it for <Countdown deadline={v.until} before="another" after="no time left: it ended" />. Then the contributor can claim the {night(v.reward)} NIGHT. If you
          do nothing, the rejection stands.
        </p>
        <Remind id={v.idHex} at={v.until} title={`Decide the appeal: ${cleanTitle(v.title) || "Untitled"}`} />
      </Section>
      <ArbiterTalk v={v} />
      {sure ? (
        <Section title="Overturn the rejection?">
          <p className="m-0 text-muted">The contributor gets the {night(v.reward)} NIGHT, and it can't be undone.</p>
          <Act v={v} a="overturn" label={`Overturn and release ${night(v.reward)} NIGHT`} call={() => overturn(work.contract!, v)} />
          <Button variant="quiet" className="self-start" onClick={() => setSure(false)}>
            Not yet
          </Button>
        </Section>
      ) : (
        <div>
          <Button size="lg" variant="ghost" disabled={!work.state || workActionError("overturn", work.state, v, now) !== null} onClick={() => setSure(true)}>
            Overturn the rejection
          </Button>
        </div>
      )}
    </>
  );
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
      landed={work.providers && work.address ? () => landedWork(work.providers!, work.address!, v.idHex, (w) => w.status === WorkStatus.REFUNDED) : undefined}
    />
  );
}

function PosterActions({ v }: { v: WorkView }) {
  const { work, now, addressText } = useSession();
  const state = work.state!;
  const contract = work.contract!;
  const canRefund = workActionError("refund", state, v, now) === null;
  const collectBy = v.until + state.collectWindow;

  const taking = v.status === WorkStatus.OPEN && !v.terms.firstToClaim && workActionError("assign", state, v, now) === null;
  return (
    <>
      <UnsentReason v={v} />
      {v.status === WorkStatus.SUBMITTED && <Review key={String(v.until)} v={v} />}
      {taking && <Applications v={v} />}
      {v.status === WorkStatus.OPEN && v.terms.firstToClaim && !canRefund && (
        <Section title="Waiting for someone to take it">
          <p className="m-0 text-muted">The first person to take it gets {span(v.terms.deliveryWindow)} to deliver.</p>
          <ShareLink v={v} />
        </Section>
      )}
      {v.status === WorkStatus.ASSIGNED && (
        <Section title="Someone is working on it">
          <p className="m-0 text-muted">
            Assigned to <span className="font-mono text-fg-2">{short(v.contributor ?? "", 6, 4)}</span>, a pseudonym for this bounty only.{" "}
            <Countdown deadline={endsAt(v)} before="They have" after="Their time ended" />
            {v.terms.firstToClaim && v.notice !== null && ". You gave notice: after that, anyone can reopen it."}
            {v.terms.firstToClaim && v.notice === null && ". If it's going nowhere you can cut it short: they keep at least " + span(state.slack) + " to deliver, then anyone can reopen it."}
          </p>
          {v.terms.firstToClaim && v.notice === null && <Act v={v} a="release" variant="ghost" label="Give notice" call={() => release(contract, v, state, now)} />}
        </Section>
      )}
      {(v.status === WorkStatus.APPROVED || (v.status === WorkStatus.SUBMITTED && now >= v.until)) && !canRefund && (
        <Section title="Waiting for the contributor to claim the reward">
          <p className="m-0 text-muted">
            The payment to their wallet will be public. If they never claim it, it can be refunded to you after {dateTime(collectBy)}.
          </p>
          <Remind id={v.idHex} at={collectBy} title={`Refund an unclaimed reward: ${cleanTitle(v.title) || "Untitled"}`} />
        </Section>
      )}
      {v.status === WorkStatus.REJECTED && (
        <Section title="You didn't accept it">
          <p className="m-0 text-muted">
            The arbiter can overturn it until <Countdown deadline={v.until} before="the appeal ends, in" after="the appeal ended" />. After that anyone can reopen it.
          </p>
          <PosterArbiterChat v={v} />
        </Section>
      )}
      {canRefund && <WorkRefund v={v} mine />}
      {!taking && <PosterMessages v={v} />}
      {v.status === WorkStatus.REFUNDED && (
        <Panel className="px-5 py-4 text-muted">
          {night(v.reward)} NIGHT is back in the wallet you posted from. <Address text={addressText(v.refundTo)} />
        </Panel>
      )}
      {v.status === WorkStatus.PAID && <Panel tone="ok" className="px-5 py-4 text-fg-2">Delivered, and {night(v.reward)} NIGHT paid to the contributor.</Panel>}
    </>
  );
}

/** Read the work, then accept it or say why not. Both ask once more, because neither can be taken back. */
function Review({ v }: { v: WorkView }) {
  const { work, now, draft } = useSession();
  const [step, setStep] = useState<"look" | "accept" | "reject">("look");
  const [opened, setOpened] = useState(false);
  const inWindow = now < v.until;
  const { state, address } = work;
  const seed = work.ps?.posterSeed;
  // Each delivery replaces the one before, and has its own review time.
  const store = useMemo(
    () => (state && address && seed ? settledStore(() => readSubmission(state, address, v.id, seed)) : constantStore<Settled<string>>({ value: null, error: null, pending: !work.ps })),
    [address, seed, v.idHex, v.until],
  );
  const link = useStore(store);
  const reason = draft(`reason:${v.idHex}`);
  const [why, setWhy] = useDraftField(reason, "text", "");
  const them = useContributorChannel(v);
  const tooLong = [...why].length > REASON_MAX;
  const reward = `${night(v.reward)} NIGHT`;

  const tell = async () => {
    if (!them.ch || !them.contact || !why.trim()) return reason.clear();
    try {
      await sendReason(them.ch, why);
      reason.clear();
    } catch {
      reason.set({ text: why, unsent: contactId(them.contact) });
    }
  };

  return (
    <Section title={inWindow ? "Review the work" : "The review time has passed"}>
      <p className="m-0 text-muted">
        {inWindow ? (
          <>
            <Countdown deadline={v.until} before="You have" after="" /> to accept or reject it. If you do nothing, the contributor can claim the {reward} without you.
          </>
        ) : (
          "You didn't answer in time, so the contributor can claim the reward."
        )}
      </p>
      {inWindow && <Remind id={v.idHex} at={v.until} title={`Review the work: ${cleanTitle(v.title) || "Untitled"}`} />}
      <Panel tone="navy" className="flex flex-col gap-2 px-5 py-4">
        {link.value !== null ? (
          <>
            <span className="text-[13px] text-private">What they delivered. Only you can read it.</span>
            <SafeLink text={link.value} onOpen={() => setOpened(true)} />
          </>
        ) : link.pending ? (
          <span className="text-sm text-muted">Opening what they delivered…</span>
        ) : (
          <span className="text-sm text-warn">{link.error?.message ?? "This browser has no key for this board, so it can't open the work."} Restore your backup, or ask the contributor for the link.</span>
        )}
      </Panel>
      {inWindow && step === "look" && (
        <div className="flex flex-wrap gap-3">
          <Button size="lg" disabled={link.pending} onClick={() => setStep("accept")}>
            Accept the work
          </Button>
          <Button size="lg" variant="ghost" disabled={link.pending} onClick={() => setStep("reject")}>
            Reject it
          </Button>
        </div>
      )}
      {inWindow && step === "accept" && (
        <Panel className="flex flex-col gap-4 px-5 py-4">
          <span className="font-medium">Accept, and release {reward} to the contributor?</span>
          {!opened && link.value !== null && webLink(link.value) && <span className="text-sm text-warn">You haven't opened the link here yet.</span>}
          <span className="text-sm text-muted">It can't be undone.</span>
          <Act v={v} a="approve" label={`Accept and release ${reward}`} call={() => approve(work.contract!, v)} />
          <Button variant="quiet" className="self-start" onClick={() => setStep("look")}>
            Go back
          </Button>
        </Panel>
      )}
      {inWindow && step === "reject" && (
        <Panel className="flex flex-col gap-4 px-5 py-4">
          <span className="font-medium">{v.terms.hasArbiter ? "Reject it? The arbiter can overturn that" : "Reject it, and open the work to others?"}</span>
          <Field
            id="why"
            label="Why it isn't accepted"
            aside={`${[...why].length}/${REASON_MAX}`}
            hint={
              <span className="text-[13px] text-muted">
                {them.ch ? "Goes to the contributor in your private chat. It isn't on chain." : them.loading ? "Looking for your chat with the contributor…" : "They haven't written to you, so this browser has no way to send it. You can still reject the work."}
              </span>
            }
          >
            <Textarea id="why" rows={3} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="What's missing, or what you'd need to see." />
          </Field>
          <Act
            v={v}
            a="reject"
            label="Reject the work"
            missing={tooLong ? "That reason is too long" : them.ch && !why.trim() ? "Say why first" : null}
            call={() => reject(work.contract!, v, now)}
            onDone={() => void tell()}
          />
          <Button variant="quiet" className="self-start" onClick={() => setStep("look")}>
            Go back
          </Button>
        </Panel>
      )}
    </Section>
  );
}
