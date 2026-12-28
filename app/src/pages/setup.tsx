// Setup: one screen at a time, and only the ones this browser needs. Then back
// to the bounty that sent you here.
import { useMemo, useState } from "react";
import { useWallet } from "@/hooks/use-wallet";
import { errorMessage } from "@/lib/errors";
import { DEFAULT_PROOF_SERVER_URL } from "@/midnight/providers";
import { NETWORK_IDS, type NetworkId } from "@/providers/wallet-context";
import { useMidnightProviders } from "@/providers/midnight-providers";
import {
  ABOUT,
  BoardView,
  CreatingView,
  DustView,
  ForgotView,
  HelperView,
  JoiningView,
  NewPassphraseView,
  ReadyView,
  SetupFrame,
  UnlockView,
  Waiting,
  WalletView,
} from "~/components/setup-views";
import { removeLocalValue } from "~/hooks/use-local-value";
import { useProofServer } from "~/hooks/use-proof-server";
import { parseInvite } from "~/lib/board-code";
import { backupMarks } from "~/lib/account";
import { covers } from "~/lib/fees";
import { networkName } from "~/lib/format";
import { STARTER_BOARDS } from "~/lib/starter";
import { setupStage } from "~/lib/setup-stage";
import { constantStore, promiseStore, settledStore, useStore, type Settled } from "~/lib/store";
import { accountIdOf, clearKeys, hasKeys } from "~/midnight/key-store";
import { forgetReturn, href, returnTo, type Route } from "~/router";
import { useSession } from "~/session";

const NO_KEYS_YET = constantStore<Settled<boolean>>({ value: null, error: null, pending: true });
const NO_ADDRESS = constantStore<string | null>(null);

export function SetupPage() {
  const wallet = useWallet();
  const { locked, proving, setProving, providers, error: providersError, unlock, unlockError } = useMidnightProviders();
  const { account, dust, deployment, boardAddress, network, creation, openBoard } = useSession();
  const server = useProofServer(proving.mode === "local" ? proving.proofServerUrl : null, 3_000);
  const [skipped, setSkipped] = useState({ helper: false, dust: false });
  const [forgot, setForgot] = useState(false);
  // Kept here, so a wrong passphrase is still in the field when the unlock screen comes back.
  const [typed, setTyped] = useState("");
  const [clearing, setClearing] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  // Counts clears: a new number looks for keys again.
  const [cleared, setCleared] = useState(0);

  const connected = wallet.status === "connected";
  const api = connected ? wallet.connectedApi : null;
  const keysStore = useMemo(() => (api ? settledStore(() => accountIdOf(api).then((id) => hasKeys(id))) : NO_KEYS_YET), [api, cleared]);
  const keys = useStore(keysStore);
  const walletName = wallet.wallets.find((w) => w.key === wallet.selectedWalletKey)?.name ?? "your wallet";

  const stage = setupStage({
    connected,
    locked,
    hasKeys: keys.value,
    providersReady: providers !== null,
    proofServer: proving.mode === "wallet" ? "unneeded" : server.status,
    dust: dust?.balance ?? null,
    skipped,
    creating: creation.running !== null || creation.error !== null || Object.keys(creation.progress).length > 0,
    boardPicked: boardAddress !== null,
    joined: deployment.contract !== null,
  });

  const dustAddressStore = useMemo(
    () => (api && stage === "dust" && network === "undeployed" ? promiseStore(() => api.getDustAddress().then((a) => a.dustAddress)) : NO_ADDRESS),
    [api, stage, network],
  );
  const dustAddress = useStore(dustAddressStore);

  // An invite has already picked the board, so there's no step for it.
  const steps = boardAddress !== null ? 2 : 3;
  const frame = { network };
  const starter = STARTER_BOARDS[network];

  const join = (text: string): string | null => {
    const invite = parseInvite(text, network);
    if ("error" in invite) return invite.error;
    openBoard(invite.code, invite.name);
    return null;
  };

  const clear = async () => {
    if (!api) return;
    setClearing(true);
    setClearError(null);
    try {
      await clearKeys(await accountIdOf(api));
      // Whatever was backed up, this browser's next keys aren't.
      for (const id of NETWORK_IDS) {
        const marks = backupMarks(id, account);
        removeLocalValue(marks.set);
        removeLocalValue(marks.at);
      }
      setForgot(false);
      setTyped("");
      setCleared((n) => n + 1);
    } catch (err: unknown) {
      setClearError(errorMessage(err, "Couldn't clear the keys"));
    } finally {
      setClearing(false);
    }
  };

  switch (stage) {
    case "wallet": {
      const found = wallet.wallets.length > 0;
      return (
        <SetupFrame
          {...frame}
          about={ABOUT.wallet}
          step={{ n: 1, of: steps, name: "Wallet" }}
          title={found ? "Connect your wallet" : "First, a wallet"}
          lead="It pays rewards, receives them, and asks you before anything is sent."
        >
          <WalletView
            wallets={wallet.wallets}
            selected={wallet.selectedWalletKey}
            onSelect={wallet.setSelectedWalletKey}
            onConnect={() => void wallet.connect()}
            connecting={wallet.status === "connecting"}
            error={wallet.error}
            network={wallet.requestedNetworkId}
            networks={NETWORK_IDS}
            onNetwork={(id) => wallet.setRequestedNetworkId(id as NetworkId)}
          />
        </SetupFrame>
      );
    }
    case "opening": {
      const problem = locked ? keys.error && errorMessage(keys.error, "This browser's storage can't be read") : providersError;
      return (
        <SetupFrame {...frame} about={ABOUT.unlock} title="One moment" lead={locked ? "Looking for your keys in this browser." : "Opening your keys. This takes a few seconds."}>
          {problem ? (
            <p role="alert" className="m-0 text-sm break-words text-bad">
              {problem}
            </p>
          ) : (
            <Waiting>Working on it…</Waiting>
          )}
        </SetupFrame>
      );
    }
    case "new-passphrase":
      return (
        <SetupFrame {...frame} about={ABOUT["new-passphrase"]} step={{ n: 2, of: steps, name: "Passphrase" }} title="Save your passphrase" lead="You type it each time you come back. Save it before you go on.">
          <NewPassphraseView onUse={unlock} />
        </SetupFrame>
      );
    case "unlock":
      return forgot ? (
        <SetupFrame {...frame} about={ABOUT.forgot} title="Start over?" lead="A forgotten passphrase can't be recovered. You can clear the keys it locked and choose a new one.">
          <ForgotView onBack={() => setForgot(false)} onClear={() => void clear()} clearing={clearing} error={clearError} />
        </SetupFrame>
      ) : (
        <SetupFrame {...frame} about={{ ...ABOUT.unlock, text: `${walletName} on ${networkName(network)}. ${ABOUT.unlock.text}` }} title="Enter your passphrase" lead="It opens your bounties, answers and refunds.">
          <UnlockView value={typed} onValue={setTyped} onUnlock={unlock} error={unlockError} onForgot={() => setForgot(true)} />
        </SetupFrame>
      );
    case "helper":
      return (
        <SetupFrame {...frame} about={ABOUT.helper} title="Start the privacy helper" lead="Open Docker Desktop, then paste this into a terminal.">
          <HelperView
            onWallet={() => setProving({ mode: "wallet", proofServerUrl: proving.proofServerUrl || DEFAULT_PROOF_SERVER_URL })}
            onSkip={() => setSkipped((s) => ({ ...s, helper: true }))}
          />
        </SetupFrame>
      );
    case "dust":
      return (
        <SetupFrame {...frame} about={ABOUT.dust} title="Your wallet needs DUST" lead="Then this page moves on by itself.">
          <DustView network={network} wallet={walletName} dustAddress={dustAddress} onSkip={() => setSkipped((s) => ({ ...s, dust: true }))} />
        </SetupFrame>
      );
    case "board":
      return (
        <SetupFrame {...frame} about={ABOUT.board} step={{ n: 3, of: 3, name: "Board" }} title="Choose a board" lead="Join one you were invited to, or start your own.">
          <BoardView
            onJoin={join}
            joining={deployment.busy === "joining"}
            onCreate={() => void creation.start()}
            canCreate={creation.ready}
            noDust={dust?.balance === 0n}
            lowDust={covers(dust?.balance ?? null, "board") === false}
            starter={starter && { name: starter.name, onOpen: () => join(starter.code) }}
            error={deployment.error}
          />
        </SetupFrame>
      );
    case "creating":
      return (
        <SetupFrame
          {...frame}
          about={ABOUT.creating}
          title={creation.running ? "Creating your board" : "Your board isn't finished"}
          lead={creation.running ? "Approve each part in your wallet, and keep this tab open." : "Go on when you're ready."}
        >
          <CreatingView
            progress={creation.progress}
            running={creation.running}
            error={creation.error}
            wallet={walletName}
            ready={creation.ready}
            onStart={() => void creation.start()}
            onCancel={creation.cancel}
          />
        </SetupFrame>
      );
    case "joining":
      return (
        <SetupFrame {...frame} about={ABOUT.board} title="Opening the board" lead="Making sure its contracts are the ones this app expects.">
          <JoiningView busy={deployment.busy === "joining"} error={deployment.error} onRetry={() => void deployment.rejoin()} onOther={deployment.forget} />
        </SetupFrame>
      );
    case "ready": {
      const back = returnTo();
      return back ? (
        <SetupFrame {...frame} about={ABOUT.ready} title="You're all set" lead="Taking you back to where you were.">
          <Return to={back} />
        </SetupFrame>
      ) : (
        <SetupFrame {...frame} about={ABOUT.ready} title="What would you like to do first?" lead="You're all set, and you can switch between the two at any time.">
          <ReadyView />
        </SetupFrame>
      );
    }
  }
}

/** Leaves for `to` as soon as it's on the page, without setup staying in the history. */
function Return({ to }: { to: Route }) {
  return (
    <span
      ref={(el) => {
        if (!el) return;
        forgetReturn();
        window.location.replace(href(to));
      }}
    >
      <Waiting>One moment…</Waiting>
    </span>
  );
}
