// Board settings: everything setup leaves out. Inviting people, test tokens,
// the board's other contracts, where proofs are made, and changing boards.
import { useState, type ReactNode } from "react";
import { toHex } from "@midnightntwrk/midnight-js-utils";
import { DEFAULT_PROOF_SERVER_URL } from "@/midnight/providers";
import { parseAmount } from "@/midnight/private-bounties-api";
import { useMidnightProviders } from "@/providers/midnight-providers";
import { CopyCommand, InviteForm, PROOF_COMMAND } from "~/components/setup-views";
import { Button, CopyButton, Dot, Input, LinkButton, Panel } from "~/components/ui";
import { WalletGate } from "~/components/wallet-gate";
import { useProofServer } from "~/hooks/use-proof-server";
import { boardCode, inviteLink, parseInvite } from "~/lib/board-code";
import { amount, networkName, short } from "~/lib/format";
import { go, href } from "~/router";
import { useSession } from "~/session";

export function SettingsPage() {
  const { network } = useSession();
  return (
    <div className="flex max-w-[720px] flex-col gap-8">
      <header className="flex flex-col gap-2">
        <h1 className="m-0 text-[36px] leading-tight font-semibold tracking-[-0.02em]">Board settings</h1>
        <p className="m-0 text-muted">Your board on {networkName(network)}, and how this browser uses it.</p>
      </header>
      <WalletGate doing="change your board's settings">
        <Invite />
        <Tokens />
        <Types />
        <Keys />
        <ChangeBoard />
      </WalletGate>
      <Proofs />
    </div>
  );
}

function Section({ title, about, children }: { title: string; about: ReactNode; children: ReactNode }) {
  return (
    <section>
      <Panel className="flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-1">
          <h2 className="m-0 text-[17px] font-semibold">{title}</h2>
          <p className="m-0 text-sm text-muted">{about}</p>
        </div>
        {children}
      </Panel>
    </section>
  );
}

function Invite() {
  const { boardAddress, work, templates, network } = useSession();
  if (!boardAddress) return null;
  const link = inviteLink(network, boardCode(boardAddress, work.address, templates.factor.address, templates.signed.address));
  return (
    <Section title="Invite people" about="Anyone with this link can read the board. They need a wallet only to post or solve.">
      <div className="flex items-center gap-2 rounded-lg border border-line-strong bg-page py-1.5 pr-1.5 pl-3.5">
        <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[13px] whitespace-nowrap text-fg-2">{link}</code>
        <CopyButton text={link} label="Copy the invite link" />
      </div>
    </Section>
  );
}

function Tokens() {
  const { canMint, mint, rewardBalance, deployment, tokenProviders } = useSession();
  const [text, setText] = useState("1000");
  const n = parseAmount(text);
  return (
    <Section title="Test tokens" about="Rewards are paid in TEST, which has no value. Solvers don't need any.">
      {canMint ? (
        <div className="flex flex-wrap items-center gap-3">
          <Input aria-label="Amount of TEST" inputMode="numeric" className="h-10 w-32 bg-page font-mono" value={text} onChange={(e) => setText(e.target.value)} />
          <Button size="lg" variant="ghost" disabled={deployment.busy !== null || !tokenProviders || n === null} busy={deployment.busy === "Minting test tokens"} onClick={() => n !== null && void mint(n)}>
            Get test tokens
          </Button>
          {rewardBalance !== null && <span className="text-sm text-muted">You have {amount(rewardBalance)} TEST</span>}
        </div>
      ) : (
        <span className="text-sm text-muted">To post here, ask the board's owner for some TEST.</span>
      )}
    </Section>
  );
}

function Types() {
  const { work, templates } = useSession();
  return (
    <Section title="Bounty types" about="Every board has verified answers. Each other type is its own contract, paying in the same token.">
      <div className="flex flex-col gap-5 text-sm">
        <ExtraStep slot={work} name="reviewed work" about="A person checks the work and approves it." busyLabel="Starting reviewed work" />
        <ExtraStep slot={templates.factor} name="factor bounties" about="Solvers prove they know two factors of a number." busyLabel="Adding factor bounties" />
        <ExtraStep slot={templates.signed} name="signed-record bounties" about="Solvers prove they hold a record an issuer signed." busyLabel="Adding signed record bounties" />
      </div>
    </Section>
  );
}

function Proofs() {
  const { proving, setProving } = useMidnightProviders();
  const local = proving.mode === "local";
  const server = useProofServer(local ? proving.proofServerUrl : null);
  const set = (mode: "local" | "wallet") => setProving({ mode, proofServerUrl: proving.proofServerUrl || DEFAULT_PROOF_SERVER_URL });
  return (
    <Section title="Proofs" about="Where the proofs behind your transactions are made.">
      <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
        <legend className="sr-only">Where proofs are made</legend>
        <label className="flex cursor-pointer items-start gap-3">
          <input type="radio" name="proving" checked={local} onChange={() => set("local")} className="mt-1 size-4 accent-brand" />
          <span className="flex flex-col">
            <span className="font-semibold">On this computer</span>
            <span className="text-sm text-muted">Your answers and keys never leave it. Needs the privacy helper running.</span>
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-3">
          <input type="radio" name="proving" checked={!local} onChange={() => set("wallet")} className="mt-1 size-4 accent-brand" />
          <span className="flex flex-col">
            <span className="font-semibold">In my wallet</span>
            <span className="text-sm text-muted">Nothing to install, but your wallet, and any service it uses, sees your answers and keys.</span>
          </span>
        </label>
      </fieldset>
      {local && (
        <span className="inline-flex items-center gap-2 text-sm">
          <Dot tone={server.status === "ready" ? "ok" : server.status === "checking" ? "muted" : "bad"} />
          {server.status === "ready" ? "The privacy helper is running" : server.status === "checking" ? "Checking the privacy helper" : "The privacy helper isn't running. Start it with:"}
        </span>
      )}
      {local && server.status === "unreachable" && <CopyCommand command={PROOF_COMMAND} />}
    </Section>
  );
}

function Keys() {
  const { backup } = useSession();
  return (
    <Section title="Your keys" about="They're only in this browser. A backup lets you move them to another one.">
      <div className="flex flex-wrap items-center gap-4">
        <LinkButton href={href({ name: "backup" })} size="lg" variant="ghost">
          Keys and backup
        </LinkButton>
        <span className={backup.needed ? "text-sm text-warn" : "text-sm text-ok"}>{backup.needed ? "Not backed up" : "Backed up"}</span>
      </div>
    </Section>
  );
}

function ChangeBoard() {
  const { deployment, network, openBoard, creation } = useSession();
  const busy = deployment.busy !== null;
  return (
    <Section title="Change board" about="Your keys for this board stay in this browser, so you can come back with its invite link. Copy that first.">
      <InviteForm
        id="other-invite"
        busy={deployment.busy === "joining"}
        onJoin={(text) => {
          const invite = parseInvite(text, network);
          if ("error" in invite) return invite.error;
          openBoard(invite.code);
          return null;
        }}
      />
      {deployment.error && <p className="m-0 text-sm break-words text-bad">{deployment.error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="ghost"
          disabled={busy || !creation.ready}
          onClick={() => {
            void creation.start();
            go({ name: "setup" });
          }}
        >
          Start a new board
        </Button>
        <Button variant="quiet" disabled={busy} onClick={deployment.forget}>
          Leave this board
        </Button>
      </div>
    </Section>
  );
}

interface ExtraSlot {
  address: string | null;
  setAddress: (a: string | null) => void;
  providers: unknown;
  contract: unknown;
  joining: boolean;
  joinError: string | null;
  retry: () => void;
  state: { rewardColor: Uint8Array } | null;
  deploy: () => Promise<void>;
}

/** One of the board's other contracts: joined, joining, or not added yet. */
function ExtraStep({ slot, name, about, busyLabel }: { slot: ExtraSlot; name: string; about: string; busyLabel: string }) {
  const { deployment, colorHex } = useSession();
  const [pasted, setPasted] = useState("");
  const busy = deployment.busy !== null;
  const valid = /^[0-9a-f]{64}$/.test(pasted.trim().toLowerCase());
  const Name = name[0]!.toUpperCase() + name.slice(1);
  if (slot.address && slot.contract) {
    const otherToken = slot.state !== null && colorHex !== null && toHex(slot.state.rewardColor) !== colorHex;
    return (
      <div className="flex flex-col gap-1">
        <span className="font-semibold">{Name}</span>
        <span className="text-muted">
          On this board, at <span className="font-mono text-[13px]">{short(slot.address, 10, 8)}</span>
        </span>
        {otherToken && <span className="text-warn">It pays in a different token from this board, so rewards and balances won't line up. Use the one that came with this board's code.</span>}
      </div>
    );
  }
  if (slot.address) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-muted">
          {slot.joining ? `Joining ${name}` : `Couldn't join ${name}`} {short(slot.address, 10, 8)}
        </span>
        {!slot.joining && (
          <>
            <Button variant="ghost" size="sm" onClick={slot.retry}>
              Retry
            </Button>
            <Button variant="quiet" onClick={() => slot.setAddress(null)}>
              Forget it
            </Button>
          </>
        )}
        {slot.joinError && <p className="m-0 w-full text-sm break-words text-bad">{slot.joinError}</p>}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <span className="font-semibold">{Name}</span>
      <span className="text-muted">{about}</span>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" disabled={busy || !slot.providers} busy={deployment.busy === busyLabel} onClick={() => void slot.deploy()}>
          Add it
        </Button>
        <span className="text-faint">or use one you have:</span>
        <Input aria-label={`${Name} contract address`} className="h-9 flex-[1_1_200px] bg-page font-mono text-[13px]" placeholder="contract address" value={pasted} onChange={(e) => setPasted(e.target.value)} />
        <Button variant="ghost" size="sm" disabled={!valid} onClick={() => slot.setAddress(pasted.trim().toLowerCase())}>
          Use it
        </Button>
      </div>
    </div>
  );
}
