// A factor or signed-record bounty. The page around the answer is the same as
// the preimage one; what differs is the answer (two factors, or a signed
// record file) and what the poster reads back.
import { useState, type ReactNode } from "react";
import { useMidnightProviders } from "@/providers/midnight-providers";
import { Status } from "@/midnight/private-bounties-api";
import { statusOf } from "~/lib/board";
import { ago, amount, dateTime, night, short, span } from "~/lib/format";
import { cleanDetails, cleanTitle, hadHiddenCharacters } from "~/lib/sanitize";
import {
  factorAnswer,
  fieldNames,
  pointText,
  readTemplateAnswer,
  recordFromFile,
  refundTemplate,
  schemaName,
  submitTemplate,
  templateRefundError,
  templateSubmitError,
  TEMPLATES,
  type SignedRecord,
  type TemplateView,
} from "~/midnight/verified-api";
import { href } from "~/router";
import { useTx } from "~/tx";
import { Address, Paid, Refund, usePayout } from "~/components/money";
import { useSession, type TemplateSession } from "~/session";
import { useDraftField } from "~/lib/drafts";
import { answerProgress } from "~/lib/progress";
import { Cost } from "~/components/cost";
import { ProgressLine } from "~/components/progress";
import { Remind } from "~/components/remind";
import { HalfDone, useHalfDone } from "~/components/half-done";
import { Countdown } from "~/components/countdown";
import { Amount, Button, Chip, CopyButton, cx, Dot, Facts, Field, Input, Panel, StatusText, Visibility, Prose } from "~/components/ui";
import { WalletGate } from "~/components/wallet-gate";

export function TemplateBounty({ slot, v }: { slot: TemplateSession; v: TemplateView }) {
  const { now, hidden, addressText, read, solvedHere } = useSession();
  const half = useHalfDone(v.idHex);
  const title = cleanTitle(v.title) || "Untitled";
  const rule = v.rule;
  const names = rule ? fieldNames(rule.schema) : null;
  return (
    <div className="flex flex-col gap-6">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-muted">
        <a href={href(v.mine ? { name: "mine" } : { name: "board" })} className="text-muted no-underline hover:text-fg">
          {v.mine ? "My bounties" : "Bounties"}
        </a>
        <span aria-hidden="true">/</span>
        <span className="truncate text-fg-2">{title}</span>
      </nav>
      <div className="flex flex-wrap items-start gap-12">
        <article className="flex min-w-0 flex-[999_1_560px] flex-col gap-8">
          <header className="flex flex-col gap-3">
            <div className="flex gap-2">
              <Chip>{TEMPLATES[v.template].name}</Chip>
              {v.mine && <Chip>Yours</Chip>}
            </div>
            <h1 className="m-0 text-[26px] leading-tight font-semibold tracking-tight sm:text-3xl">{title}</h1>
            <Prose text={cleanDetails(v.details) || "No question was given."} />
            {(hadHiddenCharacters(v.title) || hadHiddenCharacters(v.details)) && (
              <p className="m-0 text-[13px] text-warn">This listing had hidden characters (text direction or zero-width marks), removed here.</p>
            )}
          </header>
          <ProgressLine p={answerProgress({ ...v, read: read.set.has(v.idHex), readyAt: half.at === null || solvedHere.set.has(v.idHex) ? null : half.at + 20n, oneStep: v.template === "signed" }, now)} />
          <Panel tone="navy" className="flex flex-col gap-2 px-5 py-4">
            <span className="text-[13px] font-medium text-muted">What the proof checks</span>
            {v.template === "factor" ? (
              <span>
                Two whole numbers above 1 whose product is <span className="font-mono break-all">N = {v.n?.toString()}</span>.
              </span>
            ) : (
              <span>
                A <strong>{schemaName(rule!.schema) ?? "record"}</strong> signed by issuer <span className="font-mono">{short(pointText(rule!.issuerPk), 8, 6)}</span>, with{" "}
                <strong>{names![rule!.field - 1]}</strong> at least <span className="font-mono">{amount(rule!.threshold)}</span>.
              </span>
            )}
          </Panel>
          {v.mine ? <PosterSide slot={slot} v={v} /> : <SolverSide slot={slot} v={v} />}
        </article>
        <aside aria-label="Bounty details" className="flex max-w-[360px] min-w-0 flex-[1_1_300px] flex-col gap-6">
          <Panel className="px-5 py-2">
            <Facts
              rows={[
                ["Status", <StatusText {...statusOf(v, now)} />],
                ["Reward", <Amount value={night(v.reward)} />],
                [
                  v.status === Status.OPEN ? (now < v.deadline ? "Ends" : "Ended") : "Deadline",
                  <span className="flex flex-col items-end">
                    <span>{v.status === Status.OPEN ? <Countdown deadline={v.deadline} bare /> : dateTime(v.deadline)}</span>
                    {v.status === Status.OPEN && <span className="text-[13px] text-faint">{dateTime(v.deadline)}</span>}
                  </span>,
                ],
                ...((v.postedAt !== null ? [["Posted", ago(v.postedAt, now)]] : []) as [ReactNode, ReactNode][]),
                ["Kind", TEMPLATES[v.template].name],
                ["Refunds go to", v.mine ? "You" : <Address tight text={addressText(v.refundTo)} />],
                [
                  "Bounty ID",
                  <span className="inline-flex items-center gap-1 font-mono text-[13px] whitespace-nowrap">
                    {short(v.idHex, 6, 4)}
                    <CopyButton text={v.idHex} label="Copy bounty ID" />
                  </span>,
                ],
              ]}
            />
          </Panel>
          <section className="flex flex-col gap-3">
            <h2 className="m-0 text-[15px] font-semibold">When it's solved</h2>
            <Visibility
              pub={v.template === "factor" ? "That it was solved, the solver's wallet address, the amount, and the factors as ciphertext" : "That it was solved, the solver's wallet address, the amount, and the record as ciphertext"}
              priv={v.template === "factor" ? "The factors. Only the poster can decrypt them" : "The whole record. Only the poster can decrypt it"}
            />
          </section>
          {!v.mine && (
            <Button variant="quiet" className="self-start text-sm" onClick={() => (hidden.set.has(v.idHex) ? hidden.remove(v.idHex) : hidden.add(v.idHex))}>
              {hidden.set.has(v.idHex) ? "Show it on my board again" : "Hide this from my board"}
            </Button>
          )}
        </aside>
      </div>
    </div>
  );
}

function SolverSide({ slot, v }: { slot: TemplateSession; v: TemplateView }) {
  const { now, run, deployment, solvedHere, draft } = useSession();
  const payout = usePayout();
  const { proving } = useMidnightProviders();
  const tx = useTx();
  const half = useHalfDone(v.idHex);
  const d = draft(`solve:${v.idHex}`);
  const [p, setP] = useDraftField(d, "p", "");
  const [q, setQ] = useDraftField(d, "q", "");
  const [file, setFile] = useState<SignedRecord | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const title = cleanTitle(v.title) || "Untitled";

  if (solvedHere.set.has(v.idHex) && v.status === Status.SOLVED) {
    return (
      <Paid title="You solved it" idHex={v.idHex} reward={v.reward}>
        There's nothing to claim.
      </Paid>
    );
  }
  if (v.status !== Status.OPEN || now >= v.deadline) {
    return (
      <>
        <Panel className="px-5 py-4 text-muted">{v.status === Status.SOLVED ? "Someone already solved this one." : v.status === Status.REFUNDED ? "Nobody solved it, and the reward was refunded to the poster." : "The deadline has passed."}</Panel>
        {v.status === Status.OPEN && slot.contract && (
          <Refund reward={v.reward} refundTo={v.refundTo} mine={false} title={title} disabled={templateRefundError(v, now) !== null} onRefund={() => refundTemplate(slot.contract!, v)} />
        )}
      </>
    );
  }

  let answer: bigint[] | null = null;
  let inputError: string | null = null;
  if (v.template === "factor") {
    if (p.trim() || q.trim()) {
      try {
        answer = factorAnswer(p, q);
      } catch (err: unknown) {
        inputError = err instanceof Error ? err.message : String(err);
      }
    }
  } else if (file) answer = file.record;
  const err = inputError ?? templateSubmitError(v, now, answer, file?.issuerPk);
  const empty = v.template === "factor" ? !p.trim() && !q.trim() : !file;

  const loadFile = async (f: File | undefined) => {
    setFileError(null);
    setFile(null);
    if (!f) return;
    try {
      setFile(recordFromFile(await f.text()));
    } catch (e: unknown) {
      setFileError(e instanceof Error ? e.message : String(e));
    }
  };

  const submit = async () => {
    if (!slot.contract || !slot.providers || !slot.address || !answer) return;
    const a = answer;
    const ok = await run("Submitting answer", title, () => payout(v.idHex, (to) => submitTemplate(slot.contract!, slot.providers!, slot.address!, v, a, file?.signature, to, (at) => {
      half.mark(at);
      tx.report("waiting", Number(at + 20n) * 1000);
    }, () => tx.report("resending"))), {
      href: () => href({ name: "bounty", address: slot.address!, id: v.idHex }),
    });
    if (ok) {
      solvedHere.add(v.idHex);
      d.clear();
    }
  };

  return (
    <WalletGate doing="solve it">
    <section className="flex flex-col gap-3">
      {half.at !== null && deployment.busy === null && <HalfDone at={half.at} now={now} answer={v.template === "signed" ? "Choose the same record again" : p && q ? "Your factors are still here. Check them" : "Enter the same factors again"} />}
      <h2 className="m-0 text-lg font-semibold">{v.template === "factor" ? "Your two factors" : "Your signed record"}</h2>
      {v.template === "factor" ? (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
          <Field id="p" label="p">
            <Input id="p" inputMode="numeric" className="font-mono" value={p} onChange={(e) => setP(e.target.value)} />
          </Field>
          <Field id="q" label="q">
            <Input id="q" inputMode="numeric" className="font-mono" value={q} onChange={(e) => setQ(e.target.value)} />
          </Field>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <label className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-line-strong bg-surface px-5 py-6 text-center text-sm text-muted hover:border-line-hover">
            <span className="font-medium text-fg">Choose the record file your issuer gave you</span>
            <span>It's read in this browser only.</span>
            <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => void loadFile(e.target.files?.[0])} />
          </label>
          {fileError && <p className="m-0 text-sm text-bad">{fileError}</p>}
          {file && <RecordFacts record={file.record} />}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span role="status" className={cx("inline-flex items-center gap-2 text-sm", err === null ? "text-ok" : empty ? "text-muted" : "text-warn")}>
          <Dot tone={err === null ? "ok" : empty ? "muted" : "warn"} />
          {err === null
            ? v.template === "factor"
              ? "p × q = N. Checked in your browser, nothing sent yet"
              : "Right type, issuer and threshold. The proof checks the signature"
            : empty
              ? "Checked in your browser as you go"
              : err}
        </span>
        <Button disabled={err !== null || deployment.busy !== null || !slot.contract} busy={deployment.busy === "Submitting answer"} onClick={() => void submit()}>
          Submit answer
        </Button>
      </div>
      {proving.mode === "wallet" && <p className="m-0 text-sm text-warn">Your wallet is set to make the proof, so it sees your answer.</p>}
      <p className="m-0 text-sm text-faint">
        Only the poster will be able to read it. Everyone else sees ciphertext. If it's right, the {night(v.reward)} NIGHT goes to your wallet, in public. Ends in{" "}
        {span(v.deadline - now)}; a submit can take a few minutes to land.
        {v.template === "factor" && " It takes two approvals in your wallet, about 15 minutes apart: you commit to your answer first, so nobody can copy it on its way in. Keep this tab open."}
      </p>
      <p className="m-0 text-sm text-warn">The first right answer to land wins. If someone gets there before you, you've paid the fee for nothing.</p>
      <Cost fee={v.template === "factor" ? "solve" : "submit"} />
    </section>
    </WalletGate>
  );
}

function RecordFacts({ record }: { record: bigint[] }) {
  const names = fieldNames(record[0]!);
  return (
    <Panel className="px-5 py-2">
      <Facts
        rows={[
          ["Type", schemaName(record[0]!) ?? "Unknown"],
          [names[0], <span className="font-mono">{record[1]!.toString()}</span>],
          [names[1], <span className="font-mono">{record[2]!.toString()}</span>],
          [names[2], <span className="font-mono">{record[3]!.toString()}</span>],
        ]}
      />
    </Panel>
  );
}

function PosterSide({ slot, v }: { slot: TemplateSession; v: TemplateView }) {
  const { now, read, addressText } = useSession();
  const [answer, setAnswer] = useState<bigint[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const title = cleanTitle(v.title) || "Untitled";

  if (v.status === Status.SOLVED) {
    const decrypt = async () => {
      setFailed(null);
      if (!slot.ps?.posterSeed || !slot.state || !slot.address) {
        setFailed("This browser has no key for this board. Was it posted from another browser or wallet account?");
        return;
      }
      try {
        setAnswer(await readTemplateAnswer(slot.state, slot.address, v, slot.ps.posterSeed));
        read.add(v.idHex);
      } catch (err: unknown) {
        setFailed(err instanceof Error ? err.message : String(err));
      }
    };
    return (
      <section className="flex flex-col gap-3">
        <h2 className="m-0 text-lg font-semibold">{v.template === "factor" ? "The factors" : "The record"}</h2>
        {answer === null ? (
          <Panel className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <span className="text-sm text-muted">Someone solved it and was paid. What they sent is on chain, encrypted to you.</span>
            <Button onClick={() => void decrypt()}>Open it</Button>
          </Panel>
        ) : v.template === "factor" ? (
          <Panel tone="navy" className="flex flex-col gap-2 px-5 py-4">
            <span className="text-[13px] text-private">Opened in this browser. Only you can read it.</span>
            <span className="font-mono text-lg break-all">
              {answer[0]!.toString()} × {answer[1]!.toString()}
            </span>
            <span className={cx("inline-flex items-center gap-2 text-sm", answer[0]! * answer[1]! === v.n ? "text-ok" : "text-warn")}>
              <Dot tone={answer[0]! * answer[1]! === v.n ? "ok" : "warn"} />
              {answer[0]! * answer[1]! === v.n ? "Their product is N" : "Their product isn't N"}
            </span>
          </Panel>
        ) : (
          <>
            <span className="text-[13px] text-private">Opened in this browser. Only you can read it.</span>
            <RecordFacts record={answer} />
          </>
        )}
        {failed && <p className="m-0 text-sm text-bad">{failed}</p>}
      </section>
    );
  }
  if (v.status === Status.REFUNDED) return <Panel className="px-5 py-4 text-muted">{night(v.reward)} NIGHT is back in the wallet you posted from. <Address text={addressText(v.refundTo)} /></Panel>;
  if (now < v.deadline) {
    return (
      <section className="flex flex-col gap-2">
        <h2 className="m-0 text-lg font-semibold">Waiting for answers</h2>
        <p className="m-0 text-muted">The reward is locked in the contract until someone solves it or the deadline passes, in {span(v.deadline - now)}.</p>
        <Remind id={v.idHex} at={v.deadline} title={`Bounty ends: ${title}`} />
      </section>
    );
  }
  return <Refund reward={v.reward} refundTo={v.refundTo} mine title={title} disabled={templateRefundError(v, now) !== null || !slot.contract} onRefund={() => refundTemplate(slot.contract!, v)} />;
}
