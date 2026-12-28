// The conversations around reviewed work: applications, the chats between the
// poster, the contributor and the arbiter, and the reason behind a rejection.
// None of it touches the chain (~/midnight/chat).
import { useMemo, useState } from "react";
import { toHex } from "@midnightntwrk/midnight-js-utils";
import { generateSecretKey } from "nostr-tools/pure";
import { short, span } from "~/lib/format";
import { accountMarks } from "~/lib/account";
import { useFields } from "~/lib/drafts";
import { webLink } from "~/lib/links";
import { reachStore, send, type Reach } from "~/lib/relays";
import { cleanDetails, cleanTitle } from "~/lib/sanitize";
import { constantStore, promiseStore, useStore } from "~/lib/store";
import { useLocalSet, useLocalValue } from "~/hooks/use-local-value";
import { applicationEvent, arbiterKey, arbiterTag, contactKey, inboxTag, publicKeyOf, sealMessage, type Channel } from "~/midnight/chat";
import {
  assign,
  checkedPosterKey,
  contributorPseudonym,
  makeApplication,
  openApplication,
  WorkStatus,
  type OpenedApplication,
  type Point,
  type WorkView,
} from "~/midnight/work-api";
import { href } from "~/router";
import { useSession } from "~/session";
import { appealStore, ChatBox, contactId, contactPin, pinFor, useChannel, useInbox, whoIs, type Inbound } from "~/components/chat";
import { Button, CopyButton, Field, Input, Panel, Prose } from "~/components/ui";
import { Act, Section } from "~/components/work-act";

/** A set of marks kept for this account. */
export function useMarks(name: string) {
  const { network, account } = useSession();
  return useLocalSet(accountMarks(network, account)(name));
}

/**
 * Tells the poster which chat key the person who took first-to-take work has.
 * Without it they can't write to each other: the chain shows only a pseudonym.
 */
export async function introduce(v: WorkView, address: string, sk: Uint8Array, posterPk: Point): Promise<void> {
  const mine = await contactKey(sk, address, v.id);
  const code = await makeApplication(v, posterPk, { pseudonym: contributorPseudonym(address, v.id, sk), plan: "", name: "", links: [] }, mine);
  await send(applicationEvent(await inboxTag(address, v.id), code, generateSecretKey()));
}

/** This account's end of a chat about `v`, as an applicant or the contributor. */
function useContactKey(v: WorkView): bigint | null {
  const { ps, address } = useSession().work;
  return useStore(useMemo(() => (ps && address ? promiseStore(() => contactKey(ps.sk, address, v.id)) : constantStore<bigint | null>(null)), [ps, address, v.idHex]));
}

/** The applicant's or contributor's chat with the poster. In first-to-take work, the first message introduces them if taking it didn't. */
export function PosterChat({ v }: { v: WorkView }) {
  const { work } = useSession();
  const introduced = useMarks("introduced");
  const { ps, address } = work;
  const mine = useContactKey(v);
  const posterPk = work.state ? work.state.works.lookup(v.id).posterPk : null;
  const ch = useChannel(mine, posterPk, v.id);
  if (!ch) return <span className="text-sm text-faint">Opening the chat…</span>;
  const mark = `${address}:${v.idHex}`;
  const intro =
    v.terms.firstToClaim && ps && address && posterPk && !introduced.set.has(mark)
      ? async () => {
          await introduce(v, address, ps.sk, posterPk);
          introduced.add(mark);
        }
      : undefined;
  return <ChatBox ch={ch} other="the poster" beforeSend={intro} />;
}

/** What someone gives a poster to be named as arbiter, and the key it holds. */
export function useArbiterKey(): bigint | null {
  const { ps, address } = useSession().work;
  return useStore(useMemo(() => (ps && address ? promiseStore(() => arbiterKey(ps.sk, address)) : constantStore<bigint | null>(null)), [ps, address]));
}

/** The contributor's way to the arbiter after a rejection: their work, then a chat. */
export function Appeal({ v, sentLink }: { v: WorkView; sentLink: string }) {
  const { work } = useSession();
  const appealed = useMarks("appealed");
  const [typed, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const mine = useContactKey(v);
  const ch = useChannel(mine, v.arbiterKey, v.id);
  const { ps, address } = work;
  const mark = `${address}:${v.idHex}:${v.until}`;
  const link = typed ?? sentLink;
  if (!v.arbiterKey) return <p className="m-0 text-muted">This listing doesn't say how to write to the arbiter, so ask the poster to put you in touch.</p>;
  if (appealed.set.has(mark)) return ch ? <ChatBox ch={ch} other="the arbiter" /> : <span className="text-sm text-faint">Opening the chat…</span>;
  const ask = async () => {
    if (!ps || !address || mine === null) return;
    setBusy(true);
    setFailed(null);
    try {
      const code = await makeApplication(v, v.arbiterKey!, { pseudonym: contributorPseudonym(address, v.id, ps.sk), plan: "", name: "", links: [link] }, mine);
      await send(applicationEvent(await arbiterTag(address, v.id), code, generateSecretKey()));
      appealed.add(mark);
    } catch (err: unknown) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void ask();
      }}
    >
      <Field id="appeal-link" label="The work you delivered" hint={<span className="text-[13px] text-muted">The arbiter can't see it until you send it. It goes to them encrypted, and costs nothing.</span>}>
        <Input id="appeal-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" />
      </Field>
      <div>
        <Button type="submit" size="lg" busy={busy} disabled={webLink(link) === null || mine === null}>
          Ask the arbiter to look
        </Button>
      </div>
      {failed && <p role="alert" className="m-0 text-sm text-bad">{failed}</p>}
    </form>
  );
}

/** The arbiter's side: the contributor's work as they sent it, and a chat with each of them. */
export function ArbiterTalk({ v }: { v: WorkView }) {
  const { work } = useSession();
  const key = useArbiterKey();
  const { address } = work;
  const tag = useStore(useMemo(() => (address ? promiseStore(() => arbiterTag(address, v.id)) : constantStore<string | null>(null)), [address, v.idHex]));
  const appeals = useStore(useMemo(() => (tag && key !== null ? appealStore(tag, v, key) : constantStore<Inbound[] | null>(null)), [tag, key]));
  const poster = useChannel(key, work.state ? work.state.works.lookup(v.id).posterPk : null, v.id);
  const mine = key === null ? null : publicKeyOf(key);
  const wrongKey = mine !== null && (v.arbiterKey === null || v.arbiterKey.x !== mine.x || v.arbiterKey.y !== mine.y);
  // Only the assigned pseudonym counts, and it's public: two people writing under it can't be told apart here.
  const from = (appeals ?? []).filter((a) => toHex(a.pseudonym) === v.contributor);
  return (
    <>
      {wrongKey && <p className="m-0 text-sm text-warn">This listing doesn't carry your key for messages, so the contributor can't reach you here.</p>}
      <Section title="The contributor's side">
        {from.length === 0 ? (
          <p className="m-0 text-muted">They haven't sent you their work yet. The chain keeps it encrypted to the poster, so you see it once they send it to you.</p>
        ) : (
          <>
            <p className="m-0 text-sm text-warn">
              {from.length > 1 ? "More than one person is writing as the contributor, and nothing here can tell which is real." : "Nothing on chain proves this is the link they delivered."} Ask the poster whether it's what they got.
            </p>
            {from.map((a) => (
              <AppealFrom key={contactId(a.contact)} v={v} a={a} mine={key} />
            ))}
          </>
        )}
      </Section>
      <Section title="The poster's side">{poster ? <ChatBox ch={poster} other="the poster" /> : <span className="text-sm text-faint">Opening the chat…</span>}</Section>
    </>
  );
}

function AppealFrom({ v, a, mine }: { v: WorkView; a: Inbound; mine: bigint | null }) {
  const ch = useChannel(mine, a.contact, v.id);
  return (
    <Panel tone="navy" className="flex flex-col gap-3 px-5 py-4">
      {a.links.map((l, i) => (
        <SafeLink key={i} text={l} />
      ))}
      {ch && <ChatBox ch={ch} other="the contributor" />}
    </Panel>
  );
}

/** The poster's chat with the arbiter they named. */
export function PosterArbiterChat({ v }: { v: WorkView }) {
  const ch = useChannel(usePosterKey(v), v.arbiterKey, v.id);
  return v.arbiterKey === null ? <p className="m-0 text-muted">This listing doesn't carry the arbiter's key, so write to them another way.</p> : ch ? <ChatBox ch={ch} other="the arbiter" /> : <span className="text-sm text-faint">Opening the chat…</span>;
}

export const REASON_MAX = 1000;

/** Sends the contributor why their work wasn't accepted. */
export async function sendReason(ch: Channel, reason: string): Promise<void> {
  await send(await sealMessage(ch, `I didn't accept your work. ${reason.trim()}`));
}

/** The chat with whoever this work is assigned to, once they've written. */
export function useContributorChannel(v: WorkView): { ch: Channel | null; contact: Point | null; loading: boolean } {
  const { work } = useSession();
  const inbox = useInboxFor(v);
  const [pinned] = useLocalValue(contactPin(work.address, v.idHex));
  const them = (inbox ?? []).find((a) => whoIs(a, inbox ?? [], v.contributor, pinned) === "contributor");
  const ch = useChannel(usePosterKey(v), them?.contact ?? null, v.id);
  return { ch, contact: them?.contact ?? null, loading: inbox === null };
}

/** A reason that was written but that no relay took: kept, and offered again. */
export function UnsentReason({ v }: { v: WorkView }) {
  const draft = useSession().draft(`reason:${v.idHex}`);
  const { unsent, text } = useFields(draft);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [x, y] = (unsent ?? "").split(":");
  const point = useMemo(() => (x && y ? { x: BigInt(x), y: BigInt(y) } : null), [x, y]);
  const ch = useChannel(usePosterKey(v), point, v.id);
  if (!point || !text) return null;
  const again = async () => {
    if (!ch) return;
    setBusy(true);
    setFailed(null);
    try {
      await sendReason(ch, text);
      draft.clear();
    } catch (err: unknown) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel tone="warn" className="flex flex-col gap-3 px-5 py-4">
      <span className="font-medium">Your reason didn't reach the contributor</span>
      <Prose text={text} />
      <div className="flex flex-wrap items-center gap-4">
        <Button busy={busy} disabled={!ch} onClick={() => void again()}>
          Send it again
        </Button>
        <Button variant="quiet" onClick={draft.clear}>
          Don't send it
        </Button>
      </div>
      {failed && <span role="alert" className="text-sm text-bad">{failed}</span>}
    </Panel>
  );
}

export function ShareLink({ v }: { v: WorkView }) {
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
export function Applications({ v }: { v: WorkView }) {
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
      setFailed("This browser has no key for this board. Was it posted from another browser or wallet account?");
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
export function PosterMessages({ v }: { v: WorkView }) {
  const { work } = useSession();
  const inbox = useInboxFor(v);
  const assigned = v.status !== WorkStatus.OPEN ? toHex(work.state!.works.lookup(v.id).contributor) : null;
  const [pinned] = useLocalValue(contactPin(work.address, v.idHex));
  const who = (a: Inbound) => whoIs(a, inbox ?? [], assigned, pinned);
  const isContributor = (a: Inbound) => who(a) === "contributor";
  const unsure = (inbox ?? []).some((a) => who(a) === "unsure");
  const list = (inbox ?? []).filter((a) => who(a) !== "impostor").sort((a, b) => Number(isContributor(b)) - Number(isContributor(a)));
  if (inbox === null || list.length === 0) {
    return v.status === WorkStatus.OPEN ? null : <p className="m-0 text-sm text-muted">The contributor hasn't written yet. When they do, the chat opens here.</p>;
  }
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
      {intro && <span className="text-[13px] text-warn">They say they took it. Nothing on chain confirms it, so don't share anything you wouldn't tell a stranger.</span>}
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
        {assignable && <Act v={v} a="assign" label="Assign them" cost={false} call={() => {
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

/** Text from someone else: a link only when it's plainly http(s), and never sent our page as referrer. */
export function SafeLink({ text, onOpen }: { text: string; onOpen?: () => void }) {
  const clean = cleanTitle(text);
  const url = webLink(text);
  if (!url) return <span className="font-mono text-sm break-all">{clean}</span>;
  return (
    <a href={url} onClick={onOpen} target="_blank" rel="noreferrer noopener" className="font-mono text-sm break-all text-link">
      {clean}
    </a>
  );
}
