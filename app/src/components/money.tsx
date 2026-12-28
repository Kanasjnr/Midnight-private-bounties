// NIGHT going in and out of a bounty: the reward field of the post forms, the
// refund, and where a payment went. Every payment in NIGHT is public, so these
// say so where it matters.
import type { ReactNode } from "react";
import { parseNight } from "@/midnight/private-bounties-api";
import { FAUCETS } from "~/lib/faucet";
import { night, short } from "~/lib/format";
import { rememberPayment, useSession } from "~/session";
import { Cost } from "~/components/cost";
import { Amount, Button, CopyButton, Field, Panel } from "~/components/ui";

/** A wallet address, shortened, with a copy button. */
export function Address({ text, tight = false }: { text: string; tight?: boolean }) {
  return (
    <span className="inline-flex items-center font-mono text-[0.92em] whitespace-nowrap">
      {short(text, tight ? 9 : 16, tight ? 5 : 6)}
      <CopyButton text={text} label="Copy the address" />
    </span>
  );
}

/** A typed reward, in STAR, and why this wallet can't pay it (null when it can). */
export function useReward(text: string): { reward: bigint | null; short: boolean } {
  const { nightBalance } = useSession();
  const reward = parseNight(text);
  return { reward, short: reward !== null && nightBalance !== null && nightBalance < reward };
}

export const NOT_ENOUGH = "Your wallet doesn't hold enough NIGHT";

/** Under a twentieth of the wallet's NIGHT left: it makes the DUST that pays the fees. */
export const leavesAlmostNone = (balance: bigint, reward: bigint) => reward <= balance && (balance - reward) * 20n < balance;

/** The reward field of every post form. Whole NIGHT. */
export function RewardField({ value, onChange, min }: { value: string; onChange: (v: string) => void; min: bigint }) {
  const { nightBalance, network } = useSession();
  const { reward, short: notEnough } = useReward(value);
  const faucet = FAUCETS[network];
  return (
    <Field
      id="reward"
      label="Reward"
      hint={
        <span className="flex flex-col gap-1 text-[13px] text-muted">
          <span>
            {nightBalance !== null ? `You hold ${night(nightBalance)} NIGHT. ` : ""}The reward leaves your wallet when you approve the post. At least {night(min)}.
          </span>
          {notEnough && (
            <span role="alert" className="text-warn">
              You don't have enough NIGHT.{" "}
              {faucet && (
                <a href={faucet} target="_blank" rel="noreferrer" className="font-medium text-link hover:text-link-hover">
                  Get test NIGHT
                </a>
              )}
            </span>
          )}
          {reward !== null && nightBalance !== null && leavesAlmostNone(nightBalance, reward) && (
            <span role="alert" className="text-warn">
              This leaves almost no NIGHT in your wallet. NIGHT makes the DUST that pays your fees, so keep some back.
            </span>
          )}
        </span>
      }
    >
      <div className="flex h-11 items-center rounded-lg border border-line-strong bg-surface pr-3 transition-[border-color,box-shadow] focus-within:border-focus focus-within:ring-3 focus-within:ring-focus/15 hover:border-line-hover">
        <input id="reward" inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value)} className="h-full min-w-0 flex-1 border-0 bg-transparent px-3 tabular text-fg outline-none" />
        <span className="text-sm text-muted">NIGHT</span>
      </div>
    </Field>
  );
}

/** What the review step says before the wallet opens. */
export function PublicPost({ children }: { children?: ReactNode }) {
  return (
    <Panel tone="warn" className="px-5 py-4 text-sm text-fg-2">
      Your wallet address will be public on this bounty, because NIGHT payments always are. The title and text are public forever too.
      {children}
    </Panel>
  );
}

/** "+100 NIGHT, sent to your wallet": a reward this browser earned. */
export function Paid({ title, idHex, reward, children }: { title: string; idHex: string; reward: bigint; children?: ReactNode }) {
  const { paidTo } = useSession();
  const to = paidTo(idHex);
  return (
    <Panel tone="ok" className="flex flex-col gap-1 px-5 py-4">
      <span className="font-medium">{title}</span>
      <Amount value={`+${night(reward)}`} className="text-2xl" />
      <span className="text-sm text-fg-2">
        {to ? "Sent to your wallet." : "Sent to the wallet you were connected with."} {children} {to && <Address text={to} />}
      </span>
    </Panel>
  );
}

/**
 * The refund. Anyone may send it, because the contract only pays the wallet
 * the bounty was posted from: a poster who lost this browser's keys isn't
 * locked out, and a visitor can send it back for them.
 */
export function Refund({ reward, refundTo, mine, why, title, disabled, onRefund, landed }: { reward: bigint; refundTo: Uint8Array; mine: boolean; why?: string; title: string; disabled: boolean; onRefund: () => Promise<unknown>; landed?: () => Promise<unknown> }) {
  const { addressText, run, deployment } = useSession();
  return (
    <section aria-labelledby="refund-title" className="flex flex-col gap-3">
      <h2 id="refund-title" className="m-0 text-lg font-semibold">
        {why ?? "Nobody solved it before the deadline"}
      </h2>
      <p className="m-0 text-muted">
        The contract still holds {mine ? "your" : "the"} reward. Refund sends it only to the wallet {mine ? "you posted from" : "it was posted from"}.
        {!mine && " Anyone can send it, for the network fee."} <Address text={addressText(refundTo)} />
      </p>
      <div>
        <Button size="lg" variant={mine ? "primary" : "ghost"} disabled={disabled || deployment.busy !== null} busy={deployment.busy === REFUNDING} onClick={() => void run<unknown>(REFUNDING, title, onRefund, { landed })}>
          Refund {night(reward)} NIGHT
        </Button>
      </div>
      <Cost fee="small" />
    </section>
  );
}

const REFUNDING = "Refunding the reward";

/** Runs a call that pays the connected wallet, and remembers which wallet that was. */
export function usePayout() {
  const { payTo, addressText } = useSession();
  return async <T,>(idHex: string, call: (to: { bytes: Uint8Array }) => Promise<T>): Promise<T> => {
    const to = await payTo();
    const out = await call(to);
    rememberPayment(idHex, addressText(to.bytes));
    return out;
  };
}
