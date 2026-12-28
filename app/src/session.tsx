import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { combineLatest, defer, map } from "rxjs";
import { toHex } from "@midnightntwrk/midnight-js-utils";
import { MidnightBech32m, UnshieldedAddress } from "@midnightntwrk/wallet-sdk-address-format";
import { userAddressFromBech32, type UserAddressValue } from "@/lib/addresses";
import { NIGHT_COLOR } from "@/lib/tokens";
import { useDeployment, type Deployment } from "@/hooks/use-deployment";
import { useWallet } from "@/hooks/use-wallet";
import type { WalletBalances } from "@/hooks/use-wallet-balances";
import type { Ledger, PrivateBountiesPrivateState } from "@/midnight/contract";
import {
  bountyViews,
  checkBoard,
  checkedFirst,
  deployPrivateBounties,
  joinPrivateBounties,
  ledger$,
  readPrivateState,
  type BountyView,
  type PrivateBountiesContract,
} from "@/midnight/private-bounties-api";
import { useLocalSet, useLocalValue } from "~/hooks/use-local-value";
import { useNow } from "~/hooks/use-now";
import { constantStore, observableStore, pollStore, promiseStore, useStore, type Poll, type Streamed } from "~/lib/store";
import { useContractSlot, type Slot, type SlotConfig } from "~/hooks/use-contract-slot";
import {
  checkWork,
  deployWork,
  joinWork,
  readWorkState,
  WORK_ZK_ASSETS_PATH,
  work$,
  workViews,
  type WorkContract,
  type WorkLedger,
  type WorkProviders,
  type WorkView,
} from "~/midnight/work-api";
import {
  checkTemplate,
  deployTemplate,
  joinTemplate,
  readTemplateState,
  template$,
  templateViews,
  TEMPLATES,
  type Template,
  type TemplateContract,
  type TemplateLedger,
  type TemplateProviders,
  type TemplateView,
} from "~/midnight/verified-api";
import { answerItem, templateItem, workItem, type BoardItem } from "~/lib/items";
import { readOnlyIndexer } from "~/midnight/read-only";
import { NAME_MAX, type BoardCode } from "~/lib/board-code";
import { createBoard, nextStage, parseProgress, type CreateProgress, type CreateStage } from "~/lib/create-board";
import { errorMessage } from "@/lib/errors";
import { storage } from "@/lib/storage";
import type { BoardAddresses } from "~/midnight/backup";
import { checkBeforeWallet, instrument, useTx, withReason } from "~/tx";
import { SWITCHED } from "~/lib/friendly";
import { draftFor, type Draft } from "~/lib/drafts";
import { accountMarks, backupMarks } from "~/lib/account";
import { cleanTitle } from "~/lib/sanitize";

/** Where this browser remembers which wallet each reward it earned went to. */
const PAID_TO_PREFIX = "private-bounties-app:paid-to:";

export interface Session {
  deployment: Deployment<PrivateBountiesContract, void>;
  /** The network shown: the wallet's, or the one picked in setup before connecting. */
  network: string;
  /** The verified-answer contract of the board shown, joined or only browsed. */
  boardAddress: string | null;
  /** True when the board is only being read: no wallet, or not joined yet. */
  browsing: boolean;
  /** Show a board from its code: joins it when the wallet is ready, else just reads it. */
  openBoard: (code: BoardCode, name?: string | null) => void;
  /** Starting a new board, part by part. */
  creation: Creation;
  /** The joined board's public ledger, live from the indexer. */
  state: Ledger | null;
  stateError: Error | null;
  /** This wallet account's private state for the board. */
  ps: PrivateBountiesPrivateState | null;
  views: BountyView[];
  balances: WalletBalances | null;
  dust: { balance: bigint; cap: bigint } | null;
  /** The NIGHT this wallet holds, in STAR, or null before the first poll. */
  nightBalance: bigint | null;
  /** The connected wallet's NIGHT address, as text. Rewards and refunds go to it, in public. */
  nightAddress: string | null;
  /** The same address as the contract takes it, asked of the wallet again so it's the account in use. */
  payTo: () => Promise<UserAddressValue>;
  /** A contract's 32-byte wallet address, as text. */
  addressText: (bytes: Uint8Array) => string;
  /** The wallet a reward earned in this browser was sent to. */
  paidTo: (idHex: string) => string | null;
  /** Seconds, refreshed every 10 s. Live countdowns read their own faster clock (<Countdown>). */
  now: bigint;
  /** This account, as hex, the same on every network. Null until the wallet has said. */
  account: string | null;
  /** The wallet moved to another account while the page was open for this one. */
  switched: boolean;
  /** What this account has typed but not sent, under `name`. */
  draft: (name: string) => Draft;
  /** What this account did here with reviewed work, as "<contract>:<id>". */
  applied: ReturnType<typeof useLocalSet>;
  worked: ReturnType<typeof useLocalSet>;
  /** Answers this account has committed to, as "<id>:<time>" (~/components/half-done). */
  committed: ReturnType<typeof useLocalSet>;
  /** What the board is called here: a name its owner put in the invite, or your own. Unverified. */
  boardName: string | null;
  setBoardName: (name: string) => void;
  /** Per-browser marks for this board. */
  hidden: ReturnType<typeof useLocalSet>;
  read: ReturnType<typeof useLocalSet>;
  solvedHere: ReturnType<typeof useLocalSet>;
  /** One transaction at a time, shown in the tray. Resolves to null when it failed. */
  run: <T>(label: string, subject: string, fn: () => Promise<T>, opts?: { href?: (r: T) => string; retry?: false; once?: boolean; landed?: () => Promise<T | null> }) => Promise<T | null>;
  /** The board's reviewed-work contract, if it has one. */
  work: WorkSession;
  /** The board's factor and signed-record contracts, if it has them. */
  templates: Record<Template, TemplateSession>;
  /** Every bounty of both kinds, as board rows. */
  items: BoardItem[];
  /** The joined board's contracts, or null before joining. */
  board: BoardAddresses | null;
  backup: BackupStatus;
}

export interface Creation {
  /** What has landed. Empty when no board is being made. */
  progress: CreateProgress;
  /** The part running now: a transaction, or opening the finished board. */
  running: CreateStage | "open" | null;
  error: string | null;
  /** False until the wallet and the keys are ready. */
  ready: boolean;
  /** Starts, or goes on from the part that failed. */
  start: () => Promise<void>;
  /** Give up on a board that's part made. */
  cancel: () => void;
}

export interface BackupStatus {
  /** True when a joined contract's keys aren't in a backup made in this browser. */
  needed: boolean;
  /** True when it's needed and this browser has a bounty that would be lost. */
  due: boolean;
  /** When the last backup was made here (ISO), if ever. */
  at: string | null;
  /** Record that these contracts' keys are now backed up. */
  mark: (addresses: string[]) => void;
}

export interface WorkSession extends Omit<Slot<WorkContract, WorkLedger, WorkView>, "providers"> {
  providers: WorkProviders | null;
  deploy: () => Promise<void>;
}

export interface TemplateSession extends Omit<Slot<TemplateContract, TemplateLedger, TemplateView>, "providers"> {
  providers: TemplateProviders | null;
  deploy: () => Promise<void>;
}

// Module-level, so their identity is stable for the slot's stores.
const WORK_SLOT: SlotConfig<WorkContract, WorkLedger, WorkView> = {
  storageKey: "private-bounties-app:work-address:",
  zk: WORK_ZK_ASSETS_PATH,
  join: (p, a) => joinWork(p as WorkProviders, a),
  check: (p, a) => checkWork(p as WorkProviders, a),
  stream: (p, a) => work$(p as WorkProviders, a),
  readState: (p, a) => readWorkState(p as WorkProviders, a),
  views: workViews,
};

const templateSlot = (t: Template): SlotConfig<TemplateContract, TemplateLedger, TemplateView> => ({
  storageKey: `private-bounties-app:${t}-address:`,
  zk: TEMPLATES[t].zk,
  join: (p, a) => joinTemplate(t, p as TemplateProviders, a),
  check: (p, a) => checkTemplate(t, p as TemplateProviders, a),
  stream: (p, a) => template$(t, p as TemplateProviders, a),
  readState: (p, a) => readTemplateState(p as TemplateProviders, a),
  views: (state, a, ps) => templateViews(t, state, a, ps),
});
const FACTOR_SLOT = templateSlot("factor");
const SIGNED_SLOT = templateSlot("signed");

interface Board {
  state: Ledger;
  ps: PrivateBountiesPrivateState | null;
}

const NOTHING = constantStore<Streamed<Board>>({ value: null, error: null });
const NO_ADDRESS = constantStore<string | null>(null);
const NO_POLL: Poll<never> = { store: constantStore(null), refresh: () => {} };

/** Bigint-safe JSON, to compare poll replies. */
const json = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? x.toString() : x));

const SessionContext = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const tx = useTx();
  const opening = useRef<BoardCode | null>(null);
  const raw = useDeployment<PrivateBountiesContract, void>({
    // Contract handles keep the providers they were made with, so instrument
    // them here: every later call on the handle reports its steps.
    deploy: (providers) => tx.track("Starting a board", "Bounty contract", () => deployPrivateBounties(instrument(providers, tx.report))),
    // Remembered only once it has passed the join checks, and its other
    // contracts switch with it: a refused board must not replace the current one.
    join: async (providers, address) => {
      const code = opening.current?.verified === address ? opening.current : null;
      if (code) opening.current = null; // used once, whether or not the join works
      const c = await joinPrivateBounties(instrument(providers, tx.report), address);
      setSavedBoard(address);
      if (code) setExtras(code);
      return c;
    },
  });
  const { requestedNetworkId } = useWallet();
  const network = raw.networkId ?? requestedNetworkId;
  // useDeployment keeps its address in storage under this key, but reads it only
  // once it has providers. Reading it here too lets a board be browsed with no wallet.
  const [savedBoard, setSavedBoard] = useLocalValue(`private-bounties-ui:contract-address:${network}`);
  const deployment: Deployment<PrivateBountiesContract, void> = {
    ...raw,
    forget: () => {
      raw.forget();
      setSavedBoard(null);
    },
  };
  const { providers, contract, networkId } = deployment;
  const boardAddress = raw.address ?? savedBoard;
  const address = boardAddress;
  const browse = providers ? null : readOnlyIndexer(network);
  const now = useNow();

  // The ledger as the indexer pushes it, with this account's private state.
  // The private state is read once per join: its identity secret and poster
  // seed are made when the account joins and never change afterwards.
  const boardStore = useMemo(
    () =>
      providers && address && contract
        ? observableStore(
            combineLatest([ledger$(providers, address), defer(() => readPrivateState(providers, address).catch(() => null))]).pipe(
              map(([state, ps]) => ({ state, ps })),
            ),
          )
        : browse && address
          ? observableStore(
              checkedFirst(() => checkBoard({ publicDataProvider: browse }, address), () => ledger$({ publicDataProvider: browse }, address)).pipe(map((state) => ({ state, ps: null }))),
            )
          : NOTHING,
    [providers, address, contract, browse],
  );
  const board = useStore(boardStore);
  const state = board.value?.state ?? null;
  const ps = board.value?.ps ?? null;

  const { connectedApi, status } = useWallet();
  const polls = useMemo(() => {
    if (status !== "connected" || !connectedApi) return { balances: NO_POLL as Poll<WalletBalances>, dust: NO_POLL as Poll<{ balance: bigint; cap: bigint }> };
    return {
      balances: pollStore<WalletBalances>(
        () => Promise.all([connectedApi.getUnshieldedBalances(), connectedApi.getShieldedBalances()]).then(([unshielded, shielded]) => ({ unshielded, shielded })),
        10_000,
        json,
      ),
      dust: pollStore(() => connectedApi.getDustBalance(), 10_000, json),
    };
  }, [connectedApi, status]);
  const balances = useStore(polls.balances.store);
  const dust = useStore(polls.dust.store);

  const views = useMemo(() => (state && address ? bountyViews(state, address, ps) : []), [state, address, ps]);
  const nightBalance = balances ? (balances.unshielded[NIGHT_COLOR] ?? 0n) : null;
  const addressStore = useMemo(
    () => (status === "connected" && connectedApi ? promiseStore(() => connectedApi.getUnshieldedAddress().then((a) => a.unshieldedAddress)) : NO_ADDRESS),
    [connectedApi, status],
  );
  const nightAddress = useStore(addressStore);
  const account = useMemo(() => (nightAddress && networkId ? toHex(userAddressFromBech32(nightAddress, networkId).bytes) : null), [nightAddress, networkId]);
  // A wallet doesn't tell the page when its account changes, so ask now and then.
  const addressNow = useStore(
    useMemo(
      () => (status === "connected" && connectedApi ? pollStore(() => connectedApi.getUnshieldedAddress().then((a) => a.unshieldedAddress), 3_000).store : NO_ADDRESS),
      [connectedApi, status],
    ),
  );
  const switched = nightAddress !== null && addressNow !== null && addressNow !== nightAddress;
  const payTo = async (): Promise<UserAddressValue> => {
    if (!connectedApi || !networkId) throw new Error("Connect your wallet first.");
    const { unshieldedAddress } = await connectedApi.getUnshieldedAddress();
    // The page has shown where the money goes. If the account changed since, stop.
    if (nightAddress !== null && unshieldedAddress !== nightAddress) throw new Error(SWITCHED);
    return userAddressFromBech32(unshieldedAddress, networkId);
  };
  const addressText = (bytes: Uint8Array) => MidnightBech32m.encode(network, new UnshieldedAddress(Buffer.from(bytes))).asString();

  const scope = `${network}:${address ?? "none"}`;
  const hidden = useLocalSet(`private-bounties-app:hidden:${scope}`);
  // By account: another one in this browser didn't do these things.
  const mark = accountMarks(network, account);
  const read = useLocalSet(mark(`read:${address ?? "none"}`));
  const solvedMarks = useLocalSet(mark(`solved:${address ?? "none"}`));
  // Before marks were kept by account, one list served the whole browser. The
  // wallet each reward went to says whose it was.
  const oldSolved = useLocalSet(`private-bounties-app:solved:${scope}`);
  const solvedHere = useMemo(
    () => ({ ...solvedMarks, set: new Set([...solvedMarks.set, ...[...oldSolved.set].filter((id) => nightAddress !== null && storage.get(PAID_TO_PREFIX + id) === nightAddress)]) as ReadonlySet<string> }),
    [solvedMarks, oldSolved.set, nightAddress],
  );
  const applied = useLocalSet(mark("applied"));
  const worked = useLocalSet(mark("worked"));
  const committed = useLocalSet(`private-bounties-app:committed:${network}:${nightAddress ?? "none"}`);
  const [boardNameRaw, writeBoardName] = useLocalValue(`private-bounties-app:board-name:${scope}`);
  const boardName = cleanTitle(boardNameRaw ?? "").slice(0, NAME_MAX) || null;
  const draft = (name: string) => draftFor(`${network}:${account ?? "none"}:${name}`, account ? (ps?.sk ?? null) : null);

  const run: Session["run"] = async (label, subject, fn, opts) => {
    const box: { value?: Awaited<ReturnType<typeof fn>> } = {};
    const retry = () => void run(label, subject, fn, opts);
    checkBeforeWallet(async () => {
      if (!connectedApi || nightAddress === null) return;
      if ((await connectedApi.getUnshieldedAddress()).unshieldedAddress !== nightAddress) throw new Error(SWITCHED);
    });
    const ok = await deployment.run(label, async () => {
      box.value = await tx.track(label, subject, fn, { href: opts?.href, once: opts?.once, landed: opts?.landed, retry: opts?.retry === false ? undefined : retry });
    });
    // A call moves tokens, so read the balances again now.
    polls.balances.refresh();
    polls.dust.refresh();
    return ok && "value" in box ? (box.value as Awaited<ReturnType<typeof fn>>) : null;
  };

  // The board's other contracts, each in its own slot (~/hooks/use-contract-slot).
  const workSlot = useContractSlot(WORK_SLOT, network, tx.report, browse);
  const factorSlot = useContractSlot(FACTOR_SLOT, network, tx.report, browse);
  const signedSlot = useContractSlot(SIGNED_SLOT, network, tx.report, browse);
  const work: WorkSession = {
    ...workSlot,
    providers: workSlot.providers as WorkProviders | null,
    deploy: async () => {
      const p = workSlot.providers as WorkProviders | null;
      if (!p) return;
      const out = await run("Starting reviewed work", "Reviewed-work contract", () => deployWork(p));
      if (out) workSlot.setAddress(out.address);
    },
  };
  const templateSession = (t: Template, slot: Slot<TemplateContract, TemplateLedger, TemplateView>): TemplateSession => ({
    ...slot,
    providers: slot.providers as TemplateProviders | null,
    deploy: async () => {
      const p = slot.providers as TemplateProviders | null;
      if (!p) return;
      const out = await run(`Adding ${TEMPLATES[t].name.toLowerCase()} bounties`, `${TEMPLATES[t].name} contract`, () => deployTemplate(t, p));
      if (out) slot.setAddress(out.address);
    },
  });
  const templates = { factor: templateSession("factor", factorSlot), signed: templateSession("signed", signedSlot) };

  const items = useMemo(
    () => [
      ...(address ? views.map((b) => answerItem(b, address, now, { read: read.set, solvedHere: solvedHere.set, committed: committed.set })) : []),
      ...(workSlot.address && workSlot.state ? workSlot.views.map((w) => workItem(w, workSlot.state!, workSlot.address!, now, { applied: applied.set, worked: worked.set })) : []),
      ...[factorSlot, signedSlot].flatMap((slot) =>
        slot.address ? slot.views.map((v) => templateItem(v, slot.address!, now, { read: read.set, solvedHere: solvedHere.set, committed: committed.set })) : [],
      ),
    ],
    [views, address, now, read.set, solvedHere.set, committed.set, applied.set, worked.set, workSlot.views, workSlot.state, workSlot.address, factorSlot.views, factorSlot.address, signedSlot.views, signedSlot.address],
  );

  const joined: BoardAddresses | null =
    address && contract
      ? {
          verified: address,
          work: workSlot.contract ? workSlot.address : null,
          factor: factorSlot.contract ? factorSlot.address : null,
          signed: signedSlot.contract ? signedSlot.address : null,
        }
      : null;
  // By account: a backup holds only the keys of the account that made it.
  const backupKeys = backupMarks(networkId ?? "unknown", account);
  const backedUp = useLocalSet(backupKeys.set);
  const [backedUpAt, setBackedUpAt] = useLocalValue(backupKeys.at);
  const needsBackup = joined !== null && [joined.verified, joined.work, joined.factor, joined.signed].some((a) => a !== null && !backedUp.set.has(a));
  const backup: BackupStatus = {
    needed: needsBackup,
    due: needsBackup && items.some((b) => b.mine || b.working || b.earnedHere),
    at: backedUpAt,
    mark: (addresses) => {
      backedUp.addAll(addresses);
      setBackedUpAt(new Date().toISOString());
    },
  };

  const setExtras = (code: BoardCode) => {
    const slots = [
      [workSlot, code.work],
      [factorSlot, code.factor],
      [signedSlot, code.signed],
    ] as const;
    for (const [slot, a] of slots) {
      // Joining again reads the keys again, which a restored backup may have changed.
      if (a !== null && slot.address === a) slot.retry();
      else slot.setAddress(a);
    }
  };
  const join = (code: BoardCode) => {
    opening.current = code;
    return deployment.join(code.verified);
  };
  const openBoard: Session["openBoard"] = (code, name) => {
    if (name) {
      const called = cleanTitle(name).slice(0, NAME_MAX);
      if (code.verified !== boardAddress) storage.set(`private-bounties-app:board-name:${network}:${code.verified}`, called);
      // The board that's open: their own name for it wins over the link's.
      else if (!boardName) writeBoardName(called);
    }
    if (providers) return void join(code);
    setSavedBoard(code.verified);
    setExtras(code);
  };

  // Saved part by part, so a closed tab goes on from where it was.
  const [savedCreation, saveCreation] = useLocalValue(`private-bounties-app:creating:${network}`);
  const progress = useMemo(() => parseProgress(savedCreation), [savedCreation]);
  const [creating, setCreating] = useState<Pick<Creation, "running" | "error">>({ running: null, error: null });
  const creatingNow = useRef(false);
  const workProviders = workSlot.providers as WorkProviders | null;
  const creation: Creation = {
    progress,
    ...creating,
    ready: providers !== null && workProviders !== null,
    start: async () => {
      if (creatingNow.current || !providers || !workProviders) return;
      creatingNow.current = true;
      // The tray's own retry would repeat a transaction without saving its
      // result here, so these go without one: `start` is the retry.
      const step = async <T,>(label: string, subject: string, fn: () => Promise<T>): Promise<T> => {
        let failed: unknown;
        const out = await run(label, subject, () => fn().catch((err: unknown) => Promise.reject((failed = withReason(err)))), { retry: false });
        if (failed !== undefined) throw failed;
        return out as T;
      };
      setCreating({ running: nextStage(progress) ?? "open", error: null });
      try {
        const made = await createBoard(
          progress,
          {
            verified: () => step("Adding verified answers", "Bounty contract", () => deployPrivateBounties(instrument(providers, tx.report)).then((d) => d.address)),
            work: () => step("Adding reviewed work", "Reviewed-work contract", () => deployWork(workProviders).then((d) => d.address)),
          },
          (p) => {
            saveCreation(JSON.stringify(p));
            setCreating({ running: nextStage(p) ?? "open", error: null });
          },
        );
        await join({ verified: made.verified, work: made.work, factor: null, signed: null });
        // `join` reports through the deployment, and remembers the board only once it has passed the checks.
        if (storage.get(`private-bounties-ui:contract-address:${network}`) !== made.verified) throw new Error("The board is made, but it couldn't be opened yet.");
        saveCreation(null);
        setCreating({ running: null, error: null });
      } catch (err: unknown) {
        setCreating({ running: null, error: errorMessage(err, "That part didn't go through") });
      } finally {
        creatingNow.current = false;
      }
    },
    cancel: () => {
      if (creatingNow.current) return;
      saveCreation(null);
      setCreating({ running: null, error: null });
    },
  };

  const value: Session = {
    deployment,
    network,
    boardAddress,
    browsing: contract === null,
    openBoard,
    creation,
    state,
    stateError: board.error,
    ps,
    views,
    balances,
    dust,
    nightBalance,
    nightAddress,
    payTo,
    addressText,
    paidTo: (idHex) => storage.get(PAID_TO_PREFIX + idHex),
    now,
    account,
    switched,
    draft,
    applied,
    worked,
    committed,
    boardName,
    setBoardName: (name) => writeBoardName(name.trim() ? name : null),
    hidden,
    read,
    solvedHere,
    run,
    work,
    templates,
    items,
    board: joined,
    backup,
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used within a SessionProvider");
  return ctx;
}

/** Remembers which wallet a reward earned here went to: the board doesn't keep it. */
export function rememberPayment(idHex: string, address: string | null): void {
  if (address) storage.set(PAID_TO_PREFIX + idHex, address);
}
