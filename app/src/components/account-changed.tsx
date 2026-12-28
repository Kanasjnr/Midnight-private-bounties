import { short } from "~/lib/format";
import { useTx } from "~/tx";
import { useSession } from "~/session";
import { Button } from "~/components/ui";

/**
 * Covers the page while the wallet is on another account. Everything on it
 * (which bounties are yours, your keys, where money goes) belongs to the one
 * it was opened with.
 */
export function AccountChanged() {
  const { switched, nightAddress } = useSession();
  const { entries } = useTx();
  if (!switched) return null;
  const busy = entries.some((e) => e.state === "running");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-page/80 p-4 backdrop-blur-sm">
      <div role="alertdialog" aria-modal="true" aria-labelledby="changed-title" aria-describedby="changed-text" className="flex w-[460px] max-w-full flex-col gap-4 rounded-xl border border-line-strong bg-surface p-6 shadow-pop">
        <h2 id="changed-title" className="m-0 text-xl font-semibold">
          Your wallet is on another account
        </h2>
        <div id="changed-text" className="flex flex-col gap-3 text-muted">
          <p className="m-0">
            This page is open for {nightAddress && <span className="font-mono text-[13px] text-fg-2">{short(nightAddress, 16, 6)}</span>}. Switch back to it in your wallet and this message goes away.
          </p>
          {busy && <p className="m-0 text-warn">Something is still running for that account. Starting over with the new one stops it.</p>}
        </div>
        <div>
          <Button size="lg" variant={busy ? "ghost" : "primary"} autoFocus onClick={() => window.location.reload()}>
            Use the new account
          </Button>
        </div>
      </div>
    </div>
  );
}
