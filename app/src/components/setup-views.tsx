// The setup screens, as plain views: everything they show and do comes in as
// props, so each one can be rendered on its own.
import { FAUCETS } from "~/lib/faucet";
import { feeText } from "~/lib/fees";
import { useState, type FormEvent, type ReactNode } from "react";
import { Check, ChevronLeft } from "lucide-react";
import type { SetupStage } from "~/lib/setup-stage";
import { CREATE_STAGES, type CreateProgress, type CreateStage } from "~/lib/create-board";
import { networkName } from "~/lib/format";
import { passphraseProblem, passphraseRules, suggestPassphrase } from "~/lib/passphrase";
import { href } from "~/router";
import { Logo } from "~/components/top-bar";
import { Button, Input, LinkButton, Panel, SecretInput, cx } from "~/components/ui";

export const PROOF_COMMAND = "docker run -p 127.0.0.1:6300:6300 midnightntwrk/proof-server:9.0.2 midnight-proof-server -v";
const GET_WALLET = "https://1am.xyz";
const HELP = "https://github.com/Kanasjnr/Midnight-private-bounties/blob/main/app/README.md";

/** What the left side says: what you're doing here, and what stays private. */
interface About {
  over: string;
  title: string;
  text: string;
  note: [string, string];
  /** The violet one: what nobody else sees. */
  stays: [string, string];
}

/** The page around every setup screen. `step` is [this one, how many]. */
export function SetupFrame({ network, about, step, title, lead, children }: { network: string; about: About; step?: { n: number; of: number; name: string }; title: string; lead: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      {network !== "mainnet" && (
        <div role="note" className="bg-chip px-4 py-2 text-center text-[13px] text-muted">
          {networkName(network)} is a test network. NIGHT and DUST here have no value.
        </div>
      )}
      <header className="flex min-h-16 items-center justify-between border-b border-line px-4 sm:px-8">
        <Logo />
        <a href={HELP} target="_blank" rel="noreferrer" className="text-[15px] font-medium text-muted no-underline hover:text-fg">
          Help
        </a>
      </header>
      <div className="flex flex-1 flex-col lg:flex-row">
        <aside aria-label="About this step" className="order-last flex w-full flex-col gap-10 border-t border-navy-line bg-navy px-4 py-8 sm:px-8 lg:order-none lg:w-[400px] lg:shrink-0 lg:border-t-0 lg:border-r lg:px-12 lg:py-12">
          <a href={href({ name: "board" })} className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted no-underline hover:text-fg">
            <ChevronLeft aria-hidden="true" className="size-3.5" />
            Bounties
          </a>
          <div className="flex flex-col gap-2">
            <span className="text-sm text-muted">{about.over}</span>
            <span className="text-[28px] leading-tight font-semibold tracking-tight">{about.title}</span>
            <span className="text-fg-2">{about.text}</span>
          </div>
          <div className="flex flex-col gap-5 border-t border-navy-line pt-6 text-sm">
            <div className="flex flex-col gap-1">
              <span className="font-semibold">{about.note[0]}</span>
              <span className="text-muted">{about.note[1]}</span>
            </div>
            <div className="flex flex-col gap-1">
              <span className="font-semibold text-private">{about.stays[0]}</span>
              <span className="text-muted">{about.stays[1]}</span>
            </div>
          </div>
        </aside>
        <main className="flex min-w-0 flex-1 justify-center px-4 py-10 sm:px-8 sm:py-16">
          <div className="flex w-full max-w-[560px] flex-col gap-7">
            {step && (
              <div className="flex flex-col gap-2.5">
                <span className="text-sm text-muted">
                  Step {step.n} of {step.of} · {step.name}
                </span>
                <span aria-hidden="true" className="flex gap-1.5">
                  {Array.from({ length: step.of }, (_, i) => (
                    <span key={i} className={cx("h-0.5 flex-1", i < step.n ? "bg-brand" : "bg-line-strong")} />
                  ))}
                </span>
              </div>
            )}
            <header className="flex flex-col gap-2">
              <h1 className="m-0 text-[30px] leading-tight font-semibold tracking-[-0.02em]">{title}</h1>
              <p className="m-0 text-muted">{lead}</p>
            </header>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}

export const ABOUT: Record<Exclude<SetupStage, "opening" | "joining"> | "forgot", About> = {
  wallet: {
    over: "You are setting up",
    title: "A few short steps",
    text: "You do this once in each browser. After that, you only type your passphrase.",
    note: ["Just looking?", "You can read every bounty on a board without setting anything up."],
    stays: ["Stays with you", "Your answers, and what people send you. Your wallet address and the amounts are public, as NIGHT payments always are."],
  },
  "new-passphrase": {
    over: "You are protecting",
    title: "The keys to your bounties",
    text: "They open the answers people send you, and prove that work you did is yours.",
    note: ["If you forget it", "Nobody can reset it, including us. You would lose those keys."],
    stays: ["Stays with you", "The passphrase is never sent or saved anywhere. The keys stay in this browser, encrypted with it."],
  },
  unlock: {
    over: "Welcome back",
    title: "Your bounties are here",
    text: "Your passphrase opens the keys kept in this browser.",
    note: ["Just looking?", "You can read every bounty on a board without your passphrase."],
    stays: ["Stays with you", "Your passphrase is checked here in this browser and never sent."],
  },
  forgot: {
    over: "You are clearing",
    title: "This account's keys",
    text: "Only for this wallet account and only in this browser, but on every network.",
    note: ["Not affected", "The NIGHT in your wallet, bounties already paid, and refunds."],
    stays: ["A backup won't help", "It opens with the passphrase you had when you made it."],
  },
  helper: {
    over: "You are starting",
    title: "The privacy helper",
    text: "A small program on this computer, called a proof server, that builds your proofs.",
    note: ["Why it's needed", "It proves your answer is right without showing it to anyone."],
    stays: ["Stays with you", "Your answers and keys never leave this computer."],
  },
  dust: {
    over: "You are getting",
    title: "DUST for fees",
    text: "Every transaction costs a small fee in DUST.",
    note: ["Where it comes from", "Your wallet makes DUST from the NIGHT you hold."],
    stays: ["Stays with you", "Your DUST balance. Fees are paid without showing whose they are."],
  },
  board: {
    over: "You are choosing",
    title: "Where your bounties live",
    text: "A board is a shared page of bounties. Everyone on it sees the same list.",
    note: ["Public", "The bounties, rewards and deadlines on the board."],
    stays: ["Stays with you", "The keys that show which bounties are yours."],
  },
  creating: {
    over: "You are creating",
    title: "A new board",
    text: "It takes a few minutes. If one part fails, only that part is tried again.",
    note: ["Public", "The board and its settings."],
    stays: ["Stays with you", "The keys you use on this board."],
  },
  ready: {
    over: "You are ready",
    title: "That's everything",
    text: "Next time, just type your passphrase.",
    note: ["Board settings", "Invite people or add bounty types there."],
    stays: ["Stays with you", "Your keys, in this browser only."],
  },
};

const linkButton = "font-semibold text-link hover:text-link-hover";

function Box({ children, className }: { children: ReactNode; className?: string }) {
  return <Panel className={cx("flex flex-col gap-4 p-5", className)}>{children}</Panel>;
}

export function Waiting({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="m-0 flex items-center gap-3 text-muted">
      <Spinner />
      {children}
    </p>
  );
}

function Spinner() {
  return <span aria-hidden="true" className="size-4 shrink-0 animate-spin rounded-full border-2 border-line-strong border-t-link motion-reduce:animate-none" />;
}

function Failure({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="m-0 text-sm break-words text-bad">
      {children}
    </p>
  );
}

export function CopyCommand({ command }: { command: string }) {
  return (
    <Box className="gap-3">
      <code className="font-mono text-[13px] leading-6 break-words text-fg-2">{command}</code>
      <div>
        <CopyText text={command} />
      </div>
    </Box>
  );
}

function CopyText({ text, onCopied }: { text: string; onCopied?: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="ghost"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          onCopied?.();
        })
      }
    >
      {copied ? "Copied" : "Copy"}
    </Button>
  );
}

export function WalletView({
  wallets,
  selected,
  onSelect,
  onConnect,
  connecting,
  error,
  network,
  networks,
  onNetwork,
}: {
  wallets: { key: string; name: string }[];
  selected: string | null;
  onSelect: (key: string) => void;
  onConnect: () => void;
  connecting: boolean;
  error: string | null;
  network: string;
  networks: readonly string[];
  onNetwork: (id: string) => void;
}) {
  const [changing, setChanging] = useState(false);
  if (wallets.length === 0) {
    return (
      <>
        <Box>
          <div className="flex flex-col gap-1">
            <h2 className="m-0 text-[17px] font-semibold">Get a Midnight wallet</h2>
            <p className="m-0 text-muted">
              A wallet is a browser extension that holds your NIGHT and asks you before anything is sent. We use 1AM. Install it, create an account, and set it
              to {networkName(network)}.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <LinkButton href={GET_WALLET} external size="lg">
              Get 1AM
            </LinkButton>
            <Button size="lg" variant="ghost" onClick={() => window.location.reload()}>
              I've installed it
            </Button>
          </div>
        </Box>
        <p className="m-0 text-sm text-muted">The page reloads to find it, then you go on from here.</p>
      </>
    );
  }
  return (
    <>
      {wallets.map((w) => (
        <Panel key={w.key} className="flex flex-wrap items-center justify-between gap-4 p-5">
          <div>
            <h2 className="m-0 text-[17px] font-semibold">{w.name}</h2>
            <p className="m-0 text-sm text-muted">Found in this browser</p>
          </div>
          {w.key === selected ? (
            <Button size="lg" busy={connecting} onClick={onConnect}>
              Connect
            </Button>
          ) : (
            <Button size="lg" variant="ghost" disabled={connecting} onClick={() => onSelect(w.key)}>
              Use this one
            </Button>
          )}
        </Panel>
      ))}
      {error && (
        <div className="flex flex-col gap-1">
          <Failure>{error}</Failure>
          <p className="m-0 text-sm text-muted">Check that your wallet is unlocked and set to {networkName(network)}, then try again.</p>
        </div>
      )}
      {changing ? (
        <label className="flex flex-wrap items-center gap-3 text-sm text-muted">
          The network your wallet is set to
          <select
            value={network}
            onChange={(e) => onNetwork(e.target.value)}
            className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-fg"
          >
            {networks.map((id) => (
              <option key={id} value={id}>
                {networkName(id)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="m-0 text-sm text-muted">
          Using {networkName(network)}.{" "}
          <button type="button" className={linkButton} onClick={() => setChanging(true)}>
            Change network
          </button>
        </p>
      )}
    </>
  );
}

export function NewPassphraseView({ onUse }: { onUse: (passphrase: string) => void }) {
  const [suggested] = useState(suggestPassphrase);
  const [own, setOwn] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const rules = own === null ? [] : passphraseRules(own);
  // The store has the last word, for anything the three rules don't cover.
  const other = own && rules.every((r) => r.ok) ? passphraseProblem(own) : null;
  const ok = saved && (own === null || (rules.every((r) => r.ok) && other === null));
  const swap = (v: string | null) => {
    setOwn(v);
    setSaved(false);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (ok) onUse(own ?? suggested);
  };
  return (
    <form className="flex flex-col gap-7" onSubmit={submit}>
      {own === null ? (
        <Box>
          <span className="text-sm text-muted">We made you a strong one</span>
          <span className="font-mono text-lg break-all select-all">{suggested}</span>
          <div className="flex flex-wrap items-center gap-4">
            <CopyText text={suggested} />
            <button type="button" className={cx(linkButton, "text-sm")} onClick={() => swap("")}>
              Write my own
            </button>
          </div>
        </Box>
      ) : (
        <div className="flex flex-col gap-3">
          <label htmlFor="new-pass" className="text-sm font-semibold">
            Your passphrase
          </label>
          <SecretInput what="the passphrase" id="new-pass" autoComplete="new-password" value={own} onChange={(e) => setOwn(e.target.value)} />
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {rules.map((r) => (
              <li key={r.text} className={cx("flex items-center gap-2", r.ok ? "text-ok" : "text-muted")}>
                <span aria-hidden="true" className="inline-flex w-4 justify-center">
                  {r.ok ? <Check className="size-3.5" strokeWidth={3} /> : "·"}
                </span>
                {r.text}
                <span className="sr-only">{r.ok ? " (met)" : " (not met yet)"}</span>
              </li>
            ))}
          </ul>
          {other && <Failure>{other}</Failure>}
          <div>
            <button type="button" className={cx(linkButton, "text-sm")} onClick={() => swap(null)}>
              Use the suggested one
            </button>
          </div>
        </div>
      )}
      <label className="flex cursor-pointer items-center gap-3">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} className="size-4.5 accent-brand" />
        I saved it in my password manager
      </label>
      <div>
        <Button type="submit" size="lg" disabled={!ok}>
          Continue
        </Button>
      </div>
    </form>
  );
}

/** `value` is kept by the page, so a wrong passphrase is still there to look at and correct. */
export function UnlockView({ value, onValue, onUnlock, error, onForgot }: { value: string; onValue: (v: string) => void; onUnlock: (passphrase: string) => void; error: string | null; onForgot: () => void }) {
  // The error is about what was tried, so it goes away once that changes.
  const [tried, setTried] = useState(value);
  const wrong = error !== null && value === tried;
  return (
    <form
      className="flex flex-col gap-7"
      onSubmit={(e) => {
        e.preventDefault();
        if (!value) return;
        setTried(value);
        onUnlock(value);
      }}
    >
      <div className="flex flex-col gap-2">
        <label htmlFor="pass" className="text-sm font-semibold">
          Passphrase
        </label>
        <SecretInput
          what="the passphrase"
          id="pass"
          autoFocus
          autoComplete="current-password"
          aria-invalid={wrong}
          className={wrong ? "border-bad" : undefined}
          value={value}
          onChange={(e) => onValue(e.target.value)}
        />
        {wrong && <Failure>{error}</Failure>}
      </div>
      <div className="flex flex-wrap items-center gap-5">
        <Button type="submit" size="lg" disabled={!value}>
          Unlock
        </Button>
        <button type="button" className={cx(linkButton, "text-sm")} onClick={onForgot}>
          I forgot it
        </button>
      </div>
    </form>
  );
}

export function ForgotView({ onBack, onClear, clearing, error }: { onBack: () => void; onClear: () => void; clearing: boolean; error: string | null }) {
  const [text, setText] = useState("");
  return (
    <>
      <Panel tone="warn" className="flex flex-col gap-2 p-5">
        <strong className="font-semibold">You will lose access to</strong>
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-fg-2">
          <li>Answers sent to bounties you posted</li>
          <li>Payment for work you're in the middle of</li>
        </ul>
      </Panel>
      <div className="flex flex-col gap-2">
        <label htmlFor="confirm" className="text-sm font-semibold">
          Type “start over” to confirm
        </label>
        <Input id="confirm" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {error && <Failure>{error}</Failure>}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" disabled={clearing} onClick={onBack}>
          Try my passphrase again
        </Button>
        <Button size="lg" variant="ghost" busy={clearing} disabled={text.trim().toLowerCase() !== "start over"} onClick={onClear}>
          Clear keys and start over
        </Button>
      </div>
    </>
  );
}

export function HelperView({ onWallet, onSkip }: { onWallet: () => void; onSkip: () => void }) {
  return (
    <>
      <CopyCommand command={PROOF_COMMAND} />
      <Waiting>Waiting for it to start. The first time, it downloads some files.</Waiting>
      <div className="flex flex-col gap-2 border-t border-line pt-6 text-sm">
        <div className="flex flex-wrap gap-x-6 gap-y-2">
          <button type="button" className={linkButton} onClick={onWallet}>
            Let my wallet do it instead
          </button>
          <button type="button" className={linkButton} onClick={onSkip}>
            Do this later
          </button>
        </div>
        <p className="m-0 text-muted">
          With your wallet there's nothing to install, but your wallet, and any service it uses, then sees your answers and keys.
        </p>
      </div>
    </>
  );
}

export function DustView({ network, wallet, dustAddress, onSkip }: { network: string; wallet: string; dustAddress: string | null; onSkip: () => void }) {
  const faucet = FAUCETS[network];
  return (
    <>
      <ol className="m-0 flex list-decimal flex-col gap-2 pl-5">
        {faucet && <li>Get free NIGHT from the {networkName(network)} faucet</li>}
        {network === "undeployed" && <li>Fund this wallet from the examples repo, with the command below</li>}
        <li>In {wallet}, turn on DUST generation</li>
      </ol>
      {faucet && (
        <div>
          <LinkButton href={faucet} external size="lg">
            Open the {networkName(network)} faucet
          </LinkButton>
        </div>
      )}
      {network === "undeployed" && dustAddress && <CopyCommand command={`yarn fund:wallet ${dustAddress}`} />}
      <Waiting>You have 0 DUST. Checking again every few seconds.</Waiting>
      <div className="border-t border-line pt-6 text-sm">
        <button type="button" className={linkButton} onClick={onSkip}>
          Do this later
        </button>
        <span className="text-muted"> You can look around, but not post or solve.</span>
      </div>
    </>
  );
}

/** Paste an invite. `check` says what's wrong with it, or opens the board and says nothing. */
export function InviteForm({ onJoin, busy, id = "invite" }: { onJoin: (text: string) => string | null; busy: boolean; id?: string }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(onJoin(text));
      }}
    >
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          aria-label="Invite link or code"
          placeholder="Invite link or code"
          autoComplete="off"
          className="flex-[1_1_220px] bg-page"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
        />
        <Button type="submit" size="lg" className="h-11" busy={busy} disabled={!text.trim()}>
          Join
        </Button>
      </div>
      {error && <Failure>{error}</Failure>}
    </form>
  );
}

export function BoardView({ onJoin, joining, onCreate, canCreate, noDust, lowDust, starter, error }: { starter?: { name: string; onOpen: () => void }; onJoin: (text: string) => string | null; joining: boolean; onCreate: () => void; canCreate: boolean; noDust: boolean; lowDust: boolean; error: string | null }) {
  return (
    <>
      {starter && (
        <Box>
          <div>
            <h2 className="m-0 text-[17px] font-semibold">{starter.name}</h2>
            <p className="m-0 text-muted">A public board, open to everyone. The quickest way to look around.</p>
          </div>
          <div>
            <Button size="lg" busy={joining} onClick={starter.onOpen}>
              Open it
            </Button>
          </div>
        </Box>
      )}
      <Box>
        <div>
          <h2 className="m-0 text-[17px] font-semibold">I have an invite</h2>
          <p className="m-0 text-muted">Paste the link or code someone sent you.</p>
        </div>
        <InviteForm onJoin={onJoin} busy={joining} />
        {error && <Failure>{error}</Failure>}
      </Box>
      <Box>
        <div>
          <h2 className="m-0 text-[17px] font-semibold">Start a new board</h2>
          <p className="m-0 text-muted">We set everything up. You approve twice in your wallet, over a few minutes. The network fees come to {feeText("board")}.</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="lg" variant="ghost" disabled={!canCreate || joining || noDust} onClick={onCreate}>
            Create board
          </Button>
          {lowDust && <span className="text-sm text-warn">Your wallet doesn't have that much DUST yet.</span>}
        </div>
      </Box>
      <p className="m-0 text-sm text-muted">
        Used this app in another browser?{" "}
        <a href={href({ name: "backup" })} className={cx(linkButton, "no-underline")}>
          Restore your backup
        </a>
      </p>
    </>
  );
}

/** Opening the board an invite picked, or the one from last time. */
export function JoiningView({ busy, error, onRetry, onOther }: { busy: boolean; error: string | null; onRetry: () => void; onOther: () => void }) {
  if (busy || !error) return <Waiting>Checking the board's contracts…</Waiting>;
  return (
    <>
      <Failure>{error}</Failure>
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={onRetry}>
          Try again
        </Button>
        <Button size="lg" variant="ghost" onClick={onOther}>
          Choose another board
        </Button>
      </div>
    </>
  );
}

const PARTS: Record<CreateStage, [string, string]> = {
  verified: ["Verified answers", "Bounties a proof checks"],
  work: ["Reviewed work", "Bounties you check yourself"],
};

export function CreatingView({ progress, running, error, wallet, ready, onStart, onCancel }: { progress: CreateProgress; running: CreateStage | "open" | null; error: string | null; wallet: string; ready: boolean; onStart: () => void; onCancel: () => void }) {
  return (
    <>
      <ol className="m-0 flex list-none flex-col divide-y divide-line overflow-hidden rounded-lg border border-line p-0">
        {CREATE_STAGES.map((s) => {
          const done = progress[s] !== undefined;
          const active = running === s;
          return (
            <li key={s} className={cx("flex items-center gap-4 px-5 py-4", active && "bg-raised")}>
              <span className="inline-flex size-5 items-center justify-center">
                {done ? <Check aria-hidden="true" className="size-4 text-ok" strokeWidth={3} /> : active ? <Spinner /> : <span aria-hidden="true" className="size-2 rounded-full bg-line-hover" />}
              </span>
              <span className="flex flex-col">
                <span className={cx("font-semibold", !done && !active && "text-muted")}>
                  {PARTS[s][0]}
                  <span className="sr-only">{done ? " (done)" : active ? " (in progress)" : ""}</span>
                </span>
                <span className="text-sm text-muted">{active ? `${wallet} asks you to approve it. This can take a minute` : PARTS[s][1]}</span>
              </span>
            </li>
          );
        })}
      </ol>
      {running === "open" && <Waiting>Opening your board…</Waiting>}
      {error && <Failure>{error}</Failure>}
      {running === null && (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-sm text-muted">{error ? "Everything ticked above is kept. Only the rest is tried again." : "You stopped part way. Everything ticked above is kept."}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" disabled={!ready} onClick={onStart}>
              {error ? "Try again" : "Go on"}
            </Button>
            <Button size="lg" variant="ghost" onClick={onCancel}>
              Don't create it
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

export function ReadyView() {
  return (
    <div className="flex flex-col gap-4">
      <Panel className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <h2 className="m-0 text-[17px] font-semibold">Post a bounty</h2>
          <p className="m-0 text-muted">Offer a reward for an answer or a piece of work.</p>
        </div>
        <LinkButton href={href({ name: "post" })} size="lg">
          Post a bounty
        </LinkButton>
      </Panel>
      <Panel className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <h2 className="m-0 text-[17px] font-semibold">Earn a reward</h2>
          <p className="m-0 text-muted">See what is open on this board.</p>
        </div>
        <LinkButton href={href({ name: "board" })} size="lg" variant="ghost">
          Browse bounties
        </LinkButton>
      </Panel>
    </div>
  );
}
