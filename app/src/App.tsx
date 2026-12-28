import { WalletProvider } from "@/providers/wallet-context";
import { MidnightProvidersProvider } from "@/providers/midnight-providers";
import { href, useRoute, type Route } from "~/router";
import { SessionProvider, useSession } from "~/session";
import { TxProvider } from "~/tx";
import { TopBar } from "~/components/top-bar";
import { Tray } from "~/components/tray";
import { AccountChanged } from "~/components/account-changed";
import { PageTitle } from "~/components/page-title";
import { BoardPage, OpenBoardPage } from "~/pages/board";
import { BountyPage } from "~/pages/bounty";
import { MinePage } from "~/pages/mine";
import { PostPage } from "~/pages/post";
import { PostStart, PostWorkPage } from "~/pages/post-work";
import { WorkPage } from "~/pages/work";
import { SetupPage } from "~/pages/setup";
import { SettingsPage } from "~/pages/settings";
import { IssuePage } from "~/pages/issue";
import { useTheme, type Theme } from "~/theme";
import { cx } from "~/components/ui";
import { BackupPage } from "~/pages/backup";

export function App() {
  return (
    <WalletProvider>
      <MidnightProvidersProvider>
        <TxProvider>
          <SessionProvider>
            <Shell />
          </SessionProvider>
        </TxProvider>
      </MidnightProvidersProvider>
    </WalletProvider>
  );
}

function Shell() {
  const route = useRoute();
  const { switched } = useSession();
  // Setup has its own page frame.
  return (
    <>
      <PageTitle route={route} />
      <div inert={switched}>
        {route.name === "setup" ? (
          <SetupPage />
        ) : (
          <div className="flex min-h-screen flex-col">
            <a
              href="#main"
              onClick={(e) => {
                e.preventDefault(); // the address holds the route
                document.getElementById("main")?.focus();
              }}
              className="sr-only focus:not-sr-only focus:absolute focus:z-40 focus:m-2 focus:rounded-lg focus:bg-surface focus:px-4 focus:py-2"
            >
              Skip to the page
            </a>
            <TopBar route={route} />
            {route.name !== "backup" && <BackupReminder />}
            <main id="main" tabIndex={-1} className="mx-auto box-border w-full max-w-[1240px] flex-1 px-4 pt-8 pb-20 outline-none sm:px-8 sm:pt-12">
              <Page route={route} />
            </main>
            <Footer />
          </div>
        )}
        <Tray />
      </div>
      <AccountChanged />
    </>
  );
}

/** Shown once there's something to lose, not before. */
function BackupReminder() {
  const { backup } = useSession();
  if (!backup.due) return null;
  return (
    <div role="note" className="border-b border-warn-line bg-warn-bg px-4 py-2.5 text-center text-sm text-fg-2">
      You now have bounties that only this browser can open.{" "}
      <a href={href({ name: "backup" })} className="font-semibold text-link no-underline hover:text-link-hover">
        Back up your keys
      </a>
    </div>
  );
}

function Page({ route }: { route: Route }) {
  switch (route.name) {
    case "setup":
      return <SetupPage />;
    case "settings":
      return <SettingsPage />;
    case "issue":
      return <IssuePage />;
    case "backup":
      return <BackupPage />;
    case "open-board":
      return <OpenBoardPage route={route} />;
    case "post":
      return <PostStart />;
    case "post-answer":
      return <PostPage />;
    case "post-work":
      return <PostWorkPage />;
    case "work":
      // Keyed, so nothing opened or typed on one bounty shows on the next.
      return <WorkPage key={`${route.address}:${route.id}`} route={route} />;
    case "mine":
      return <MinePage />;
    case "bounty":
      return <BountyPage key={`${route.address}:${route.id}`} route={route} />;
    case "board":
      return <BoardPage />;
  }
}

function ThemeSwitch() {
  const [theme, setTheme] = useTheme();
  const options: [Theme, string][] = [
    ["system", "System"],
    ["light", "Light"],
    ["dark", "Dark"],
  ];
  return (
    <div role="group" aria-label="Theme" className="inline-flex rounded-full border border-line p-0.5">
      {options.map(([t, label]) => (
        <button
          key={t}
          type="button"
          aria-pressed={theme === t}
          onClick={() => setTheme(t)}
          className={cx("h-6 rounded-full px-2.5 text-xs font-medium transition-colors", theme === t ? "bg-chip text-fg" : "text-faint hover:text-fg")}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Footer() {
  const link = "text-faint no-underline hover:text-fg";
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-4 px-4 pt-6 pb-8 text-[13px] text-faint sm:px-8">
        <span className="flex flex-wrap items-center gap-4">
          Private Bounties · open source, built on Midnight
          <ThemeSwitch />
        </span>
        <nav aria-label="Footer" className="flex flex-wrap gap-5">
          <a className={link} href="https://github.com/Kanasjnr/Midnight-private-bounties" target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a className={link} href="https://github.com/Kanasjnr/Midnight-private-bounties/blob/main/ARCHITECTURE.md" target="_blank" rel="noreferrer">
            Design notes
          </a>
          <a className={link} href="https://github.com/Kanasjnr/Midnight-private-bounties/issues" target="_blank" rel="noreferrer">
            Report a problem
          </a>
          <a className={link} href="#/issue">
            Issue signed records
          </a>
          <a className={link} href="https://docs.midnight.network" target="_blank" rel="noreferrer">
            Midnight docs
          </a>
        </nav>
      </div>
    </footer>
  );
}
