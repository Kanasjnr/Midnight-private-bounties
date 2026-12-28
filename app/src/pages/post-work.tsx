// Posting: first the kind, then, for reviewed work, its terms. The windows
// are what the contract enforces, so the form says what each one means for
// both sides before anything is signed.
import { useState } from "react";
import { useWallet } from "@/hooks/use-wallet";
import { useMidnightProviders } from "@/providers/midnight-providers";
import { DETAILS_MAX, parseAmount, postTime, randomBytes32, TITLE_MAX } from "@/midnight/private-bounties-api";
import { toHex } from "@midnightntwrk/midnight-js-utils";
import { dateTime, night, span } from "~/lib/format";
import { cleanTitle } from "~/lib/sanitize";
import { KEY_LINE_LENGTH, parseArbiterInvite, postWork, termsError, withArbiterKey, workCircuits } from "~/midnight/work-api";
import { go, href } from "~/router";
import { useSession } from "~/session";
import { useDraftField } from "~/lib/drafts";
import { postedWork, type Posted } from "~/midnight/landed";
import { Cost } from "~/components/cost";
import { KindCard, Loading } from "~/pages/board";
import { NOT_ENOUGH, PublicPost, RewardField, useReward } from "~/components/money";
import { Amount, Button, cx, Field, Input, LinkButton, Panel, Textarea, Visibility } from "~/components/ui";

const DAY = 86_400n;

export function PostStart() {
  const { work } = useSession();
  return (
    <div className="flex flex-col gap-8">
      <header className="flex max-w-[640px] flex-col gap-2">
        <h1 className="m-0 text-[36px] leading-tight font-semibold tracking-[-0.02em]">Post a bounty</h1>
        <p className="m-0 text-muted">Pick by who decides the work is done: you, or a proof.</p>
      </header>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(300px,1fr))] gap-4">
        <KindCard to={{ name: "post-work" }} title="Reviewed work" foot="Building, writing, design, events, community work">
          You pick an applicant or let someone take it. They deliver within a window, and claim the reward once you accept the work. If
          you don't review in time, they can claim it anyway.
        </KindCard>
        <KindCard to={{ name: "post-answer" }} title="Verified answer" foot="Puzzles, crypto challenges, verified data">
          A zero-knowledge proof checks the answer and pays the solver in the same transaction. Only you can read the answer.
        </KindCard>
      </div>
      {!work.address && (
        <p className="m-0 text-sm text-muted">
          This board doesn't have reviewed work yet. <a href={href({ name: "settings" })} className="text-link">Add it in board settings</a>.
        </p>
      )}
    </div>
  );
}

export function PostWorkPage() {
  const { status } = useWallet();
  const { locked } = useMidnightProviders();
  const { work, deployment } = useSession();
  if (status !== "connected" || locked || !deployment.address || !work.address) {
    return (
      <div className="flex flex-col items-start gap-4 py-16">
        <p className="m-0 text-lg text-muted">To post reviewed work, connect a wallet, enter your passphrase and open a board that has it.</p>
        <LinkButton href={href({ name: "setup" })}>Get set up</LinkButton>
      </div>
    );
  }
  if (!work.state) return <Loading what="Loading the board" error={work.joinError ?? work.stateError?.message ?? null} />;
  return <PostWorkForm />;
}

function days(text: string): bigint | null {
  const n = parseAmount(text);
  return n === null ? null : n * DAY;
}

function PostWorkForm() {
  const { work, now, payTo, run, deployment, draft } = useSession();
  const d = draft("post-work");
  const state = work.state!;
  const [step, setStep] = useState<"edit" | "review">("edit");
  // The same for every try at this post, so a late one can't lock a second reward.
  const [salt] = useState(randomBytes32);
  // Kept if they leave the page.
  const [title, setTitle] = useDraftField(d, "title", "");
  const [details, setDetails] = useDraftField(d, "details", "");
  const [reward, setReward] = useDraftField(d, "reward", "300");
  const [who, setWho] = useDraftField(d, "who", "pick");
  const firstToClaim = who === "first";
  const [deliver, setDeliver] = useDraftField(d, "deliver", "14");
  const [review, setReview] = useDraftField(d, "review", "7");
  const [deadline, setDeadline] = useDraftField(d, "deadline", "30");
  const [arbiter, setArbiter] = useDraftField(d, "arbiter", "");
  const [appeal, setAppeal] = useDraftField(d, "appeal", "7");

  const { reward: parsedReward, short } = useReward(reward);
  const named = parseArbiterInvite(arbiter);
  const isMe = named !== null && work.ps !== null && toHex(named.id) === toHex(workCircuits.arbiterId(work.ps.sk));
  const arbiterError = !arbiter.trim() ? null : !named ? "That isn't an arbiter code. It starts with pbarb1" : isMe ? "That's your own code. An arbiter has to be someone else" : null;
  const maxDetails = named ? DETAILS_MAX - KEY_LINE_LENGTH : DETAILS_MAX;
  const input = {
    title,
    details: withArbiterKey(details, named?.key ?? null),
    reward: parsedReward ?? 0n,
    firstToClaim,
    deliveryWindow: days(deliver) ?? 0n,
    reviewWindow: days(review) ?? 0n,
    deadline: now + (days(deadline) ?? 0n),
    arbiter: named?.id ?? null,
    appealWindow: days(appeal) ?? 0n,
    salt,
    postedAt: postTime(Number(now) * 1000),
  };
  const error =
    parsedReward === null
      ? "Enter the reward as a whole number"
      : details.trim() === ""
        ? title.trim() === ""
          ? "Give the bounty a title"
          : "Say what the work is"
        : [...details.trim()].length > maxDetails
          ? `Keep the description under ${maxDetails} characters${named ? ", so the arbiter's code fits" : ""}`
          : (arbiterError ?? termsError(state, input, now) ?? (short ? NOT_ENOUGH : null));
  const claimsClose = input.deadline - input.deliveryWindow + 60n;
  const shownTitle = cleanTitle(title) || "Untitled work";
  const { contract, providers, address } = { contract: work.contract, providers: work.providers, address: work.address };

  const post = async () => {
    if (!contract || !providers || !address || error) return;
    const out = await run<Posted>("Posting work", shownTitle, async () => postWork(contract, providers, address, input, await payTo()), {
      once: true,
      href: (r) => href({ name: "work", address, id: toHex(r.id) }),
      landed: () => postedWork(providers, address, salt),
    });
    if (out) {
      d.clear();
      go({ name: "work", address, id: toHex(out.id) });
    }
  };

  return (
    <div className="flex flex-wrap-reverse items-start gap-12">
      <aside aria-label="Summary" className="flex max-w-[380px] min-w-0 flex-[1_1_300px] flex-col gap-6">
        <Panel className="flex flex-col gap-3 p-5">
          <span className="text-[13px] font-medium text-muted">You are posting</span>
          <span className="text-lg leading-snug font-semibold break-words">{shownTitle}</span>
          <Amount value={parsedReward !== null ? night(parsedReward) : "–"} className="text-3xl" />
          <ul className="m-0 flex list-disc flex-col gap-1.5 pl-4.5 text-sm text-fg-2 marker:text-faint">
            <li>{firstToClaim ? "The first person to take it gets it; you can cut that short, with notice" : "You read applications and pick who works on it"}</li>
            <li>They have {days(deliver) ? span(days(deliver)!) : "–"} to deliver</li>
            <li>You have {days(review) ? span(days(review)!) : "–"} to review, or they can claim the reward anyway</li>
            <li>{input.arbiter ? `An arbiter can overturn a rejection within ${days(appeal) ? span(days(appeal)!) : "–"}` : "No arbiter: a rejection reopens the work"}</li>
          </ul>
        </Panel>
        <Visibility
          pub="Title, description, the windows and deadline, the status, a pseudonym for whoever is assigned, the reward, your wallet address, and the wallet that gets paid"
          privLabel="Never public"
          priv="Who applied, what they told you, and what they submitted"
        />
        <p className="m-0 text-[13px] text-muted">
          Applications and chat travel over public relays. They can't read them, but they see your IP address. Your bounties show
          your wallet, so a relay can connect the two. Use Tor or a VPN if that matters.
        </p>
      </aside>

      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
        <div className="flex items-center justify-between gap-4 text-sm text-muted">
          <span>
            Step {step === "edit" ? 1 : 2} of 2 · {step === "edit" ? "Terms" : "Review"}
          </span>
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
              if (!error) setStep("review");
            }}
          >
            <h1 className="m-0 text-2xl font-semibold tracking-tight">Work someone delivers and you review</h1>
            <Field id="title" label="Title" aside={`${[...title.trim()].length}/${TITLE_MAX}`}>
              <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Write a migration guide for the latest SDK" />
            </Field>
            <Field id="details" label="What the work is" aside={`${[...details.trim()].length}/${maxDetails}`}>
              <Textarea id="details" rows={5} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="What should be delivered, and how you'll judge it. The contributor submits a link." />
            </Field>
            <RewardField value={reward} onChange={setReward} min={state.minReward} />
            <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
              <legend className="mb-2 text-sm font-medium">Who works on it</legend>
              <div role="group" className="flex gap-0.5 rounded-lg bg-chip p-0.5">
                {([[false, "You pick an applicant"], [true, "First to take it"]] as const).map(([v, label]) => (
                  <button key={label} type="button" aria-pressed={firstToClaim === v} onClick={() => setWho(v ? "first" : "pick")} className={cx("h-9 flex-1 rounded-md text-sm font-medium transition-colors", firstToClaim === v ? "bg-page text-fg shadow-sm ring-1 ring-line" : "text-muted hover:text-fg")}>
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-[13px] text-muted">
                {firstToClaim
                  ? "For small, well-defined tasks. Anyone can take it at once; if it goes nowhere, you can cut it short, with notice."
                  : "Applications with a plan arrive on this bounty's page, where you can chat with each applicant and assign one of them."}
              </span>
            </fieldset>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-4">
              <DaysField id="deliver" label="Time to deliver" value={deliver} onChange={setDeliver} />
              <DaysField id="review" label="Time to review" value={review} onChange={setReview} />
              <DaysField id="deadline" label="Final deadline" value={deadline} onChange={setDeadline} suffix="days from now" />
            </div>
            <span className="-mt-3 text-[13px] text-muted">
              New people can start until {dateTime(claimsClose)}, while a full delivery window still fits before the deadline.
              If nobody delivers by the deadline, you can refund the reward to your wallet.
            </span>
            <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
              <legend className="mb-2 text-sm font-medium">Arbiter (optional)</legend>
              <Input aria-label="Arbiter code" aria-invalid={arbiterError !== null} className="font-mono text-[13px]" placeholder="Paste their arbiter code. Leave empty for none." value={arbiter} onChange={(e) => setArbiter(e.target.value)} />
              {arbiterError && <span role="alert" className="text-[13px] text-bad">{arbiterError}</span>}
              {named && <DaysField id="appeal" label="Time to appeal" value={appeal} onChange={setAppeal} />}
              <span className="text-[13px] text-muted">Someone both sides trust to settle a dispute. They find their code in their board settings on this same board. Their only power is to overturn your rejection. Without one, people may not want to take your work on, because you alone decide whether they're paid.</span>
            </fieldset>
            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
              {error && (title || details) && <span className="mr-auto text-sm text-warn">{error}</span>}
              <LinkButton href={href({ name: "post" })} variant="ghost" size="lg">
                Back
              </LinkButton>
              <Button type="submit" size="lg" disabled={error !== null}>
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
              <p className="m-0 text-muted">This goes on chain exactly as shown. The contract holds both of you to these terms.</p>
            </div>
            <dl className="m-0 grid grid-cols-[160px_minmax(0,1fr)] overflow-hidden rounded-lg border border-line text-sm">
              {(
                [
                  ["Title", shownTitle],
                  ["What the work is", details.trim()],
                  ["Reward", `${parsedReward !== null ? night(parsedReward) : "–"} NIGHT`],
                  ["Who works on it", firstToClaim ? "First to take it" : "You pick an applicant"],
                  ["Time to deliver", span(input.deliveryWindow)],
                  ["Time to review", span(input.reviewWindow)],
                  ["Final deadline", dateTime(input.deadline)],
                  ["Arbiter", input.arbiter ? `Yes, with ${span(input.appealWindow)} to appeal` : "None"],
                ] as const
              ).map(([k, v], i) => (
                <div key={k} className="contents">
                  <dt className={cx("px-5 py-3 text-muted", i > 0 && "border-t border-line-soft")}>{k}</dt>
                  <dd className={cx("m-0 px-5 py-3 break-words whitespace-pre-wrap", i > 0 && "border-t border-line-soft")}>{v}</dd>
                </div>
              ))}
            </dl>
            <PublicPost>
              {" "}
              Once someone has submitted, you can refund the reward only if it goes unclaimed for {span(state.collectWindow)} after the review window.
            </PublicPost>
            <Cost fee="post" />
            <div className="flex flex-wrap justify-end gap-3 border-t border-line pt-5">
              <Button variant="ghost" size="lg" onClick={() => setStep("edit")} disabled={deployment.busy !== null}>
                Edit
              </Button>
              <Button size="lg" disabled={error !== null || deployment.busy !== null || !contract} busy={deployment.busy === "Posting work"} onClick={() => void post()}>
                Approve and post
              </Button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function DaysField({ id, label, value, onChange, suffix = "days" }: { id: string; label: string; value: string; onChange: (v: string) => void; suffix?: string }) {
  return (
    <Field id={id} label={label}>
      <div className="flex h-11 items-center rounded-lg border border-line-strong bg-surface pr-3 transition-[border-color,box-shadow] focus-within:border-focus focus-within:ring-3 focus-within:ring-focus/15 hover:border-line-hover">
        <input id={id} inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} className="h-full w-full min-w-0 border-0 bg-transparent px-3 tabular text-fg outline-none" />
        <span className="text-sm whitespace-nowrap text-muted">{suffix}</span>
      </div>
    </Field>
  );
}

