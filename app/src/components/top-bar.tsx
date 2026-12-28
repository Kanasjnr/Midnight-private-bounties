import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useWallet } from "@/hooks/use-wallet";
import { useMidnightProviders } from "@/providers/midnight-providers";
import { networkName, short, SPECK_PER_DUST, STAR_PER_NIGHT, units } from "~/lib/format";
import { href, type Route } from "~/router";
import { useSession } from "~/session";
import { Button, cx, Dot, LinkButton } from "~/components/ui";
import { Notifications } from "~/components/my-activity";

export function Logo() {
  return (
    <a href={href({ name: "board" })} className="inline-flex items-center gap-2 text-[17px] font-bold tracking-tight text-fg no-underline">
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
        <rect x="9" y="9" width="6" height="6" rx="1" fill="var(--color-brand)" />
      </svg>
      <span className="max-[430px]:sr-only">Private Bounties</span>
    </a>
  );
}

export function TopBar({ route }: { route: Route }) {
  const { status, networkId, requestedNetworkId } = useWallet();
  const { locked } = useMidnightProviders();
  const { items } = useSession();
  const connected = status === "connected";
  const ready = connected && !locked;
  const toRead = items.filter((b) => b.needs !== null).length;

  const tabs: { route: Route; label: string; badge?: number }[] = [
    { route: { name: "board" }, label: "Board" },
    { route: { name: "mine" }, label: "My bounties", badge: toRead },
  ];

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-page/85 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-8 gap-y-0 px-4 pt-2.5 sm:min-h-16 sm:px-8 sm:pb-2.5 lg:gap-y-3">
        <Logo />
        <nav aria-label="Main" className="order-last flex w-full gap-6 lg:order-none lg:w-auto">
          {tabs.map((t) => {
            const on = t.route.name === route.name || (t.route.name === "board" && (route.name === "bounty" || route.name === "work"));
            return (
              <a
                key={t.label}
                href={href(t.route)}
                aria-current={on ? "page" : undefined}
                className={cx("inline-flex h-9 items-center gap-2 text-[15px] font-medium no-underline transition-colors hover:text-fg", on ? "text-fg" : "text-muted")}
              >
                {t.label}
                {t.badge ? <span className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-sm bg-chip px-1.5 text-xs font-medium text-fg tabular">{t.badge}</span> : null}
              </a>
            );
          })}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden h-8 items-center gap-2 px-1 text-[13px] text-muted sm:inline-flex">
            <Dot tone={connected ? "ok" : "muted"} />
            {networkName(connected ? networkId : requestedNetworkId)}
          </span>
          {connected && (
            <span className="hidden md:block">
              <Balances />
            </span>
          )}
          {ready && <Notifications />}
          {connected ? <Account /> : <LinkButton href={href({ name: "setup" })} variant="ghost">
              Connect<span className="max-sm:sr-only"> wallet</span>
            </LinkButton>}
          <LinkButton href={href(ready ? { name: "post" } : { name: "setup" })}>
            Post<span className="max-sm:sr-only"> a bounty</span>
          </LinkButton>
        </div>
      </div>
    </header>
  );
}

/** NIGHT pays rewards, DUST pays fees: the two balances a user needs here. */
function Balances() {
  const { nightBalance, dust } = useSession();
  const cell = "inline-flex items-baseline gap-1.5 px-3";
  const sep = <span aria-hidden="true" className="h-4 w-px bg-line-strong" />;
  return (
    <div aria-label="Wallet balances" className="inline-flex h-9 items-center rounded-full border border-line bg-surface text-sm">
      <span className={cell} title="NIGHT pays the rewards">
        <span className="tabular font-medium">{nightBalance === null ? "–" : units(nightBalance, STAR_PER_NIGHT)}</span>
        <span className="text-muted">NIGHT</span>
      </span>
      {sep}
      <span className={cell} title="DUST pays the network fees">
        <span className="tabular font-medium">{dust ? units(dust.balance, SPECK_PER_DUST, 1) : "–"}</span>
        <span className="text-muted">DUST</span>
      </span>
    </div>
  );
}

/** The end of an address, which is what tells two accounts apart. */
const shortAddress = (a: string) => `…${a.slice(-6)}`;

function Account() {
  const { wallets, selectedWalletKey, disconnect, networkId } = useWallet();
  const { backup, nightAddress } = useSession();
  const [open, setOpen] = useState(false);
  const name = wallets.find((w) => w.key === selectedWalletKey)?.name ?? "Wallet";

  return (
    <div className="relative" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen(!open)}
        className="inline-flex h-9 items-center gap-2 rounded-full border border-line-strong pr-3 pl-1 text-sm font-medium transition-colors hover:border-line-hover hover:bg-raised"
      >
        <span aria-hidden="true" className="inline-flex size-7 items-center justify-center rounded-full bg-chip text-[11px] font-semibold">
          {name.slice(0, 2).toUpperCase()}
        </span>
        <span className="hidden font-mono text-[13px] sm:inline">{nightAddress ? shortAddress(nightAddress) : name}</span>
        <span className="sr-only">{name} account</span>
        {backup.due && <Dot tone="warn" />}
        <span className="sr-only">{backup.due ? " (keys not backed up)" : ""}</span>
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </button>
      {open && (
        // Clicking anywhere outside the menu lands on this backdrop and closes it.
        <div aria-hidden="true" className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
      )}
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-2 flex w-72 flex-col gap-1 rounded-lg border border-line bg-surface p-2 shadow-pop">
          <div className="flex flex-col gap-2 px-2 py-1.5 text-sm md:hidden">
            <span className="text-xs text-faint">{networkName(networkId)}</span>
            <Balances />
          </div>
          <div className="px-2 py-1.5 text-xs text-faint">
            Wallet address, where rewards are paid
            <div className="mt-0.5 font-mono text-[12px] break-all text-fg-2">{nightAddress ? short(nightAddress, 18, 8) : "–"}</div>
          </div>
          <a role="menuitem" href={href({ name: "settings" })} onClick={() => setOpen(false)} className="rounded-md px-2 py-1.5 text-sm text-fg no-underline hover:bg-chip">
            Board settings
          </a>
          <a role="menuitem" href={href({ name: "backup" })} onClick={() => setOpen(false)} className="flex items-center justify-between rounded-md px-2 py-1.5 text-sm text-fg no-underline hover:bg-chip">
            Keys and backup
            {backup.needed && <span className="text-xs text-warn">Not backed up</span>}
          </a>
          <Button
            role="menuitem"
            variant="quiet"
            className="justify-start rounded-md px-2 py-1.5 text-left font-medium text-fg hover:bg-chip hover:text-fg"
            onClick={() => {
              setOpen(false);
              disconnect();
            }}
          >
            Disconnect
          </Button>
        </div>
      )}
    </div>
  );
}
