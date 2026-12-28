// Post a verified-answer bounty (the preimage template): details, then a
// review of exactly what goes on chain, then one signed transaction that
// escrows the reward.
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useWallet } from "@/hooks/use-wallet";
import { pureCircuits } from "@/midnight/contract";
import { useMidnightProviders } from "@/providers/midnight-providers";
import {
  commitDelayError,
  DETAILS_MAX,
  encodeAnswer,
  listingError,
  parseAmount,
  postError,
  postNewBounty,
  postTime,
  randomBytes32,
  TITLE_MAX,
} from "@/midnight/private-bounties-api";
import { toHex } from "@midnightntwrk/midnight-js-utils";
import { night, span } from "~/lib/format";
import { cleanTitle } from "~/lib/sanitize";
import { go, href } from "~/router";
import { useSession } from "~/session";
import { Loading } from "~/pages/board";
import { TemplatePostForm } from "~/pages/post-template";
import { NOT_ENOUGH, PublicPost, RewardField, useReward } from "~/components/money";
import { Amount, Button, cx, Dot, Field, Input, LinkButton, Panel, Textarea, Visibility } from "~/components/ui";

const PRESETS = [
  { label: "1 hour", seconds: 3_600n },
  { label: "24 hours", seconds: 86_400n },
  { label: "7 days", seconds: 604_800n },
] as const;

/** How hard the answer is to find by hashing guesses: 0 (empty) to 3. */
export function answerStrength(answer: string): 0 | 1 | 2 | 3 {
  const a = answer.trim();
  const len = [...a].length;
  if (len === 0) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(a)).length;
  if (len < 12) return 1;
  return len < 20 || classes < 3 ? 2 : 3;
}

const STRENGTH = [
  { tone: "muted", text: "Only its hash is published, so anyone can test guesses against it" },
  { tone: "warn", text: "Easy to find by hashing guesses. Make it longer" },
  { tone: "muted", text: "Findable with effort. Make it longer, or add numbers and symbols" },
  { tone: "ok", text: "Hard to find by guessing" },
] as const;

export function PostPage() {
  const { status } = useWallet();
  const { locked } = useMidnightProviders();
  const { deployment, state } = useSession();
  if (status !== "connected" || locked || !deployment.address) {
    return (
      <div className="flex flex-col items-start gap-4 py-16">
        <p className="m-0 text-lg text-muted">Posting needs a wallet, an unlocked store and a board.</p>
        <LinkButton href={href({ name: "setup" })}>Get set up</LinkButton>
      </div>
    );
  }
  if (!state) return <Loading what="Reading the board from the indexer" error={deployment.error} />;
  return <TemplateChoice />;
}

const CHOICES = [
  ["preimage", "Preimage", "Solvers find a word or phrase; only its hash is public"],
  ["factor", "Factor", "Solvers find two factors of a number you publish"],
  ["signed", "Signed record", "Solvers hold a record an issuer signed, meeting a threshold"],
] as const;

/** Which checker: the preimage form below, or a factor or signed-record one. */
function TemplateChoice() {
  const { templates } = useSession();
  const [pick, setPick] = useState<(typeof CHOICES)[number][0]>("preimage");
  const t = pick === "preimage" ? null : pick;
  const slot = t === null ? null : templates[t];
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-4">
        <h1 className="m-0 text-[36px] leading-tight font-semibold tracking-[-0.02em]">A question with a checked answer</h1>
        <div role="group" aria-label="Template" className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
          {CHOICES.map(([k, label, about]) => (
            <button
              key={k}
              type="button"
              aria-pressed={pick === k}
              onClick={() => setPick(k)}
              className={cx("flex flex-col gap-1 rounded-lg border px-4 py-3 text-left transition-colors", pick === k ? "border-fg bg-raised" : "border-line bg-surface hover:border-line-hover")}
            >
              <span className="font-medium">{label}</span>
              <span className="text-[13px] text-muted">{about}</span>
            </button>
          ))}
        </div>
      </header>
      {slot === null || t === null ? (
        <PostForm />
      ) : !slot.address ? (
        <p className="m-0 text-muted">
          This board has no {t === "factor" ? "factor" : "signed-record"} contract yet. <a href={href({ name: "settings" })} className="text-link">Add one in board settings</a>.
        </p>
      ) : !slot.state ? (
        <Loading what="Reading the contract from the indexer" error={slot.joinError ?? slot.stateError?.message ?? null} />
      ) : (
        <TemplatePostForm key={t} t={t} />
      )}
    </div>
  );
}

function PostForm() {
  const { state, deployment, views, now, payTo, run } = useSession();
  const { proving } = useMidnightProviders();
  const [step, setStep] = useState<"edit" | "review">("edit");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [answer, setAnswer] = useState("");
  const [show, setShow] = useState(false);
  const [reward, setReward] = useState("100");
  const [preset, setPreset] = useState<string>("24 hours");
  const [customHours, setCustomHours] = useState("48");
  // The same for every try at this post, so a late one can't lock a second reward.
  const [salt] = useState(randomBytes32);
  if (!state) return null;
  const { contract, providers, address, busy } = deployment;

  const window_ = preset === "Custom" ? (parseAmount(customHours) ?? 0n) * 3_600n : (PRESETS.find((p) => p.label === preset)?.seconds ?? 0n);
  const postedAt = postTime(Number(now) * 1000);
  const deadline = now + window_;
  const { reward: parsedReward, short } = useReward(reward);

  let answerError: string | null = null;
  let answerTaken = false;
  if (answer.trim()) {
    try {
      const hash = pureCircuits.answerHash(encodeAnswer(answer));
      answerTaken = views.some((b) => b.target === hash);
    } catch (err: unknown) {
      answerError = err instanceof Error ? err.message : String(err);
    }
  }
  const strength = answerStrength(answer);
  const textError = listingError(title, details);
  const termsError = parsedReward === null ? "Enter a whole number" : commitDelayError(state) ?? postError(state, parsedReward, deadline, postedAt);
  const ready = !textError && answer.trim() !== "" && !answerError && !answerTaken && !termsError && !short && window_ > 0n;
  const blocker = textError ?? (answer.trim() === "" ? "Enter the answer" : (answerError ?? (answerTaken ? "Another bounty on this board has the same answer" : termsError ? termsText(termsError, state.minReward, state.minWindow) : short ? NOT_ENOUGH : null)));

  const post = async () => {
    if (!contract || !providers || !address || parsedReward === null) return;
    const out = await run(
      "Posting bounty",
      cleanTitle(title),
      async () => postNewBounty(contract, providers, address, { title, details, answer, reward: parsedReward, deadline, postedAt, salt, refundTo: await payTo() }),
      { once: true, href: (r) => href({ name: "bounty", address, id: toHex(r.id) }) },
    );
    if (out) {
      setAnswer("");
      go({ name: "bounty", address, id: toHex(out.id) });
    }
  };

  const shownTitle = cleanTitle(title) || "Untitled bounty";
  return (
    <div className="flex flex-wrap-reverse items-start gap-12">
      <aside aria-label="Summary" className="flex max-w-[380px] min-w-0 flex-[1_1_300px] flex-col gap-6">
        <Panel className="flex flex-col gap-3 p-5">
          <span className="text-[13px] font-medium text-muted">You are posting</span>
          <span className="text-lg leading-snug font-semibold break-words">{shownTitle}</span>
          <Amount value={parsedReward !== null ? night(parsedReward) : "–"} className="text-3xl" />
          <span className="text-sm text-muted">
            Held by the contract until someone solves it. If nobody does before the deadline{window_ > 0n ? ` (in ${span(window_)})` : ""}, you can refund it to your wallet.
          </span>
        </Panel>
        <Visibility
          pub="Title, question, deadline, a hash of the answer, the reward, and your wallet address"
          privLabel="Stays with you"
          priv="The answer, and the key that decrypts what solvers send"
        />
      </aside>

      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
        <div className="flex items-center justify-between gap-4 text-sm text-muted">
          <span>Step {step === "edit" ? 1 : 2} of 2 · {step === "edit" ? "Details" : "Review"}</span>
          <span aria-hidden="true" className="flex w-24 gap-1">
            <span className="h-1 flex-1 rounded-full bg-fg" />
            <span className={cx("h-1 flex-1 rounded-full", step === "review" ? "bg-fg" : "bg-chip")} />
          </span>
        </div>

        {step === "edit" ? (
          <form
            className="flex flex-col gap-6"
            onSubmit={(e) => {
              e.preventDefault();
              if (ready) setStep("review");
            }}
          >
            <Field id="title" label="Title" aside={`${[...title.trim()].length}/${TITLE_MAX}`}>
              <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="A short name for the board" />
            </Field>
            <Field id="details" label="Question" aside={`${[...details.trim()].length}/${DETAILS_MAX}`}>
              <Textarea id="details" rows={4} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="What should solvers answer? Say exactly what format you expect." />
            </Field>
            <Field
              id="answer"
              label="Answer"
              aside={`${new TextEncoder().encode(answer.trim()).length}/124 bytes`}
              hint={
                <span role="status" className={cx("inline-flex items-center gap-2 text-[13px]", answerError || answerTaken ? "text-bad" : STRENGTH[strength].tone === "ok" ? "text-ok" : STRENGTH[strength].tone === "warn" ? "text-warn" : "text-muted")}>
                  <Dot tone={answerError || answerTaken ? "bad" : STRENGTH[strength].tone} />
                  {answerError ?? (answerTaken ? "Another bounty on this board already has this answer" : STRENGTH[strength].text)}
                </span>
              }
            >
              <div className="relative">
                <Input id="answer" type={show ? "text" : "password"} autoComplete="off" spellCheck={false} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Never leaves this browser" className="pr-11" />
                <button type="button" aria-label={show ? "Hide the answer" : "Show the answer"} onClick={() => setShow(!show)} className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1.5 text-muted hover:text-fg">
                  {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </Field>
            <RewardField value={reward} onChange={setReward} min={state.minReward} />
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-2 text-sm font-medium">Deadline</legend>
              <div role="group" className="flex gap-0.5 rounded-lg bg-chip p-0.5">
                {[...PRESETS.map((p) => p.label), "Custom"].map((label) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={preset === label}
                    onClick={() => setPreset(label)}
                    className={cx("h-9 flex-1 rounded-md text-sm font-medium transition-colors", preset === label ? "bg-page text-fg shadow-sm ring-1 ring-line" : "text-muted hover:text-fg")}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {preset === "Custom" && (
                <label className="flex items-center gap-2 text-sm text-muted">
                  <Input aria-label="Hours until the deadline" inputMode="numeric" className="h-9 w-24 font-mono" value={customHours} onChange={(e) => setCustomHours(e.target.value)} />
                  hours from now
                </label>
              )}
              <span className="text-[13px] text-muted">
                This board needs at least {span(state.minWindow)}. After the deadline nobody can solve it, and you can refund the reward.
              </span>
            </fieldset>
            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
              {blocker && (title || details || answer) && <span className="mr-auto text-sm text-warn">{blocker}</span>}
              <LinkButton href={href({ name: "post" })} variant="ghost" size="lg">
                Back
              </LinkButton>
              <Button type="submit" size="lg" disabled={!ready}>
                Continue
              </Button>
            </div>
          </form>
        ) : (
          <section aria-labelledby="rv" className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <h1 id="rv" className="m-0 text-3xl font-semibold tracking-tight">
                Review
              </h1>
              <p className="m-0 text-muted">This goes on chain exactly as shown, and can't be edited or removed later.</p>
            </div>
            <dl className="m-0 grid grid-cols-[140px_minmax(0,1fr)] overflow-hidden rounded-lg border border-line text-sm">
              {(
                [
                  ["Title", shownTitle],
                  ["Question", details.trim()],
                  ["Reward", `${parsedReward !== null ? night(parsedReward) : "–"} NIGHT`],
                  ["Deadline", `In ${span(window_)}`],
                  ["Answer", "Only its hash is published"],
                ] as const
              ).map(([k, v], i) => (
                <div key={k} className="contents">
                  <dt className={cx("px-5 py-3 text-muted", i > 0 && "border-t border-line-soft")}>{k}</dt>
                  <dd className={cx("m-0 px-5 py-3 break-words whitespace-pre-wrap", i > 0 && "border-t border-line-soft")}>{v}</dd>
                </div>
              ))}
            </dl>
            <PublicPost />
            {proving.mode === "wallet" && (
              <p className="m-0 text-sm text-warn">Your wallet is set to make the proof, so it sees this bounty's key and the secret that marks it as yours.</p>
            )}
            <div className="flex flex-wrap justify-end gap-3 border-t border-line pt-5">
              <Button variant="ghost" size="lg" onClick={() => setStep("edit")} disabled={busy !== null}>
                Edit
              </Button>
              <Button size="lg" disabled={!ready || busy !== null || !contract} busy={busy === "Posting bounty"} onClick={() => void post()}>
                Approve and post
              </Button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function termsText(err: string, minReward: bigint, minWindow: bigint): string {
  if (err === "Deadline is too soon") return `The deadline has to be at least ${span(minWindow)} away`;
  if (err === "Reward is below the minimum") return `The reward has to be at least ${night(minReward)} NIGHT`;
  return err;
}
