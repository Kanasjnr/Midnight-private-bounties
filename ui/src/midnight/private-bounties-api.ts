// Contract operations the UI calls. Each one is the browser counterpart of a
// step in the Node test (examples/private-bounties/src/test/bounty_preimage.test.ts);
// the only difference is where `providers` came from.
//
//  1. **Rewards are NIGHT.** `postBounty` takes the reward from the wallet that
//     signs the post: the contract asks to receive the amount, and the wallet
//     adds the NIGHT while balancing. Amounts are in STAR, 10^6 to a NIGHT.
//  2. **Who gets paid.** The poster names the wallet a refund goes back to, and
//     the solver names the wallet the reward goes to. Both are the connected
//     wallet's own address here (`walletUserAddress`), and both are public.
//  3. **Answers in private state.** The `answer` witness reads private state,
//     so `submitAnswer` writes the answer there just before the call and
//     clears it right after (audit S3), whether the call succeeded or not.
//
// Seed file: generated once by `yarn new:ui` from contract-info.json, then
// yours to edit. The drift check ignores it.
import { findDeployedContract, type FoundContract } from "@midnightntwrk/midnight-js-contracts";
import {
  CompactTypeBytes,
  CompactTypeVector,
  encodeContractAddress,
  persistentHash,
  type ContractAddress,
} from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import { toHex } from "@midnightntwrk/midnight-js-utils";
import { map, type Observable } from "rxjs";
import { Contract as PrivateBounties, Status, type Delivery } from "../../../contract/managed/bounty_preimage/contract/index.js";
import { assertSafeBoard, deployImmutable, type Template } from "../../../contract/deploy.js";
import { posterKeyFor } from "../../../contract/keys.js";
import { retryRefused } from "../../../contract/retry.js";
import { NO_ANSWER, witnesses } from "../../../contract/witnesses.js";
import {
  CompiledPrivateBountiesContract,
  createInitialPrivateState,
  type PrivateBountiesPrivateState,
  PRIVATE_STATE_ID,
  pureCircuits,
  type Contract,
  ledger,
  type Ledger,
} from "./contract";
import type { UserAddressValue } from "@/lib/addresses";
import { STAR_PER_NIGHT } from "@/lib/tokens";
import { contractStateData, type PrivateBountiesProviders } from "./providers";

export { Status, type Delivery };

/** 32 bytes from the browser's CSPRNG: secret keys, seeds, salts. */
export function randomBytes32(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

function pad32(label: string): Uint8Array {
  const out = new Uint8Array(32);
  out.set(new TextEncoder().encode(label));
  return out;
}

// --- the bounty contract (the UI's own) ----------------------------------------

export type PrivateBountiesContract = FoundContract<Contract>;

/**
 * A new private state for this wallet account at one bounty contract: a fresh
 * identity secret (the poster's pseudonym is derived from it) and a fresh
 * poster seed (each bounty's encryption key is derived from it, keys.ts).
 * Both live only in this browser's encrypted store.
 */
export function newPrivateState(): PrivateBountiesPrivateState {
  return { ...createInitialPrivateState(randomBytes32()), posterSeed: randomBytes32() };
}

/**
 * The deploy-time minimums this UI deploys with: a reward of at least 10 NIGHT, and
 * a bounty open for at least 30 minutes. Together they make spam posts lock up
 * capital for a while (second audit, L1).
 */
export const MIN_REWARD = 10n * STAR_PER_NIGHT;
export const MIN_WINDOW = 30n * 60n;
/**
 * How long an answer must have been committed to before it can be submitted.
 * A poster can read the answer in the pending submission, and can stop that
 * submission from landing (fourth audit, H1). So this has to leave time to
 * notice, and to prove, approve and land it again, before their copy is usable.
 */
export const COMMIT_DELAY = 600n;

const TEMPLATE: Template<Ledger> = {
  contract: new PrivateBounties(witnesses),
  ledger,
  args: (s) => [s.minReward, s.minWindow, s.commitDelay],
};

/** Refuses a board whose commit delay is too short to protect a solver. */
export function assertCommitDelay(state: { commitDelay: bigint }): void {
  if (state.commitDelay < COMMIT_DELAY) {
    throw new Error("This board's commit delay is too short: its posters could take your answer without paying.");
  }
}

/** Deploy a bounty contract. Its rewards are held and paid in NIGHT. */
export async function deployPrivateBounties(
  providers: PrivateBountiesProviders,
): Promise<{ contract: PrivateBountiesContract; address: ContractAddress }> {
  const deployed: PrivateBountiesContract = await deployImmutable(providers, {
    compiledContract: CompiledPrivateBountiesContract,
    privateStateId: PRIVATE_STATE_ID,
    initialPrivateState: newPrivateState(),
    args: [MIN_REWARD, MIN_WINDOW, COMMIT_DELAY],
  });
  return {
    contract: deployed,
    address: deployed.deployTxData.public.contractAddress,
  };
}

/**
 * Attach to an existing deployment by address. findDeployedContract fetches
 * the on-chain state and checks that its verifier keys match the ones we serve
 * (a wrong address or a different contract fails here, before any tx).
 *
 * Private state: findDeployedContract *overwrites* whatever is stored under
 * PRIVATE_STATE_ID whenever it is given an `initialPrivateState`. So reuse the
 * stored state when there is one (a reload, or the deployer re-joining with a
 * persistent store) and only create a new one otherwise.
 */
export async function joinPrivateBounties(
  providers: PrivateBountiesProviders,
  address: ContractAddress,
): Promise<PrivateBountiesContract> {
  assertCommitDelay(await assertSafeBoard(providers, CompiledPrivateBountiesContract, address, TEMPLATE));
  const stored = await providers.privateStateProvider.forContract(address).get(PRIVATE_STATE_ID);
  if (stored !== null) {
    return findDeployedContract(providers, {
      compiledContract: CompiledPrivateBountiesContract,
      contractAddress: address,
      privateStateId: PRIVATE_STATE_ID,
    });
  }
  return findDeployedContract(providers, {
    compiledContract: CompiledPrivateBountiesContract,
    contractAddress: address,
    privateStateId: PRIVATE_STATE_ID,
    initialPrivateState: newPrivateState(),
  });
}

/** This browser's private state for the contract at `address`, if any. */
export async function readPrivateState(
  providers: PrivateBountiesProviders,
  address: ContractAddress,
): Promise<PrivateBountiesPrivateState | null> {
  return providers.privateStateProvider.forContract(address).get(PRIVATE_STATE_ID);
}

async function writePrivateState(
  providers: PrivateBountiesProviders,
  address: ContractAddress,
  state: PrivateBountiesPrivateState,
): Promise<void> {
  await providers.privateStateProvider.forContract(address).set(PRIVATE_STATE_ID, state);
}

/**
 * A circuit's arguments without its leading CircuitContext, i.e. what
 * `contract.callTx.<circuit>(...)` takes. Not `Parameters<callTx[c]>`: callTx
 * members are overloaded, and `Parameters` picks the last overload, whose
 * first parameter is a TransactionContext.
 */
export type CircuitArgs<K extends keyof Contract["provableCircuits"]> =
  Parameters<Contract["provableCircuits"][K]> extends [unknown, ...infer A] ? A : never;

/** Circuit `postBounty(salt, reward, refundTo, posterPk, target, deadline, title, details, postedAt)`. */
export async function postBounty(
  contract: PrivateBountiesContract,
  ...args: CircuitArgs<"postBounty">
) {
  return contract.callTx.postBounty(...args);
}

/** Circuit `submit(id, to, usableAt)`. The answer must have been committed to first (`commitTo`). */
export async function submit(
  contract: PrivateBountiesContract,
  ...args: CircuitArgs<"submit">
) {
  return contract.callTx.submit(...args);
}

/** Circuit `refund(id)`. Anyone can send it; the NIGHT only goes back to the bounty's `refundTo`. */
export async function refund(
  contract: PrivateBountiesContract,
  ...args: CircuitArgs<"refund">
) {
  return contract.callTx.refund(...args);
}

/** Longest title and question the page accepts. The contract sets no limit; every character is public and paid for. */
export const TITLE_MAX = 80;
export const DETAILS_MAX = 1000;

/** Why a title and question can't be posted, or null. Both are trimmed first. */
export function listingError(title: string, details: string): string | null {
  const t = title.trim();
  const d = details.trim();
  if (t === "") return "Give the bounty a title";
  if ([...t].length > TITLE_MAX) return `Title is over ${TITLE_MAX} characters`;
  if (d === "") return "Write the question";
  if ([...d].length > DETAILS_MAX) return `Question is over ${DETAILS_MAX} characters`;
  return null;
}

/**
 * The post time to record: a minute before the browser's clock, so a block
 * clock running slightly behind can't reject it, rounded down to 5 minutes, so
 * a device whose clock is off doesn't leave the same offset on every bounty it
 * posts (second audit, L2). The contract accepts anything from 15 minutes
 * before the block time up to the block time, which leaves about 9 minutes for
 * the post to land.
 */
export function postTime(nowMs: number = Date.now()): bigint {
  const t = Math.floor(nowMs / 1000) - 60;
  return BigInt(t - (((t % 300) + 300) % 300));
}

/**
 * Why `postBounty` would reject this reward and deadline, or null. It mirrors
 * the circuit's window and reward checks, in the circuit's order, against the
 * deployment's minimums in public state.
 */
export function postError(state: Ledger, reward: bigint, deadline: bigint, postedAt: bigint): string | null {
  if (deadline < postedAt + state.minWindow) return "Deadline is too soon";
  if (deadline > postedAt + MAX_OPEN) return "Deadline is too far away";
  if (reward < state.minReward) return "Reward is below the minimum";
  if (reward <= 0n) return "Reward has no value";
  return null;
}

/** The contracts' cap on how far away a deadline may be: two years. */
export const MAX_OPEN = 63_072_000n;

/** What a poster fills in. `deadline` is in seconds since the Unix epoch (block time). */
export interface NewBounty {
  /** Public, shown on the board. */
  title: string;
  /** Public: the question the answer must solve. */
  details: string;
  answer: string;
  /** In STAR. */
  reward: bigint;
  /** The wallet a refund goes back to: the poster's own. Public. */
  refundTo: UserAddressValue;
  deadline: bigint;
  /** Defaults to `postTime()`. */
  postedAt?: bigint;
}

/**
 * Post a bounty: lock the reward (NIGHT from the connected wallet), publish the answer's hash, and the poster's encryption
 * key for this bounty. The answer itself is never stored or sent.
 */
export async function postNewBounty(
  contract: PrivateBountiesContract,
  providers: PrivateBountiesProviders,
  address: ContractAddress,
  input: NewBounty,
) {
  const invalid = listingError(input.title, input.details);
  if (invalid) throw new Error(invalid);
  const ps = await readPrivateState(providers, address);
  if (!ps?.posterSeed) throw new Error("This browser has no poster seed for this contract: rejoin it first.");
  const answer = encodeAnswer(input.answer);
  // The ID comes from a fresh salt and the poster's secret, so a pending post
  // can't be front-run with its own ID (second audit, L3).
  const salt = randomBytes32();
  const id = pureCircuits.bountyIdFor(salt, ps.sk);
  const key = await posterKeyFor(ps.posterSeed, address, id);
  const tx = await postBounty(
    contract,
    salt,
    input.reward,
    input.refundTo,
    pureCircuits.posterPublicKey(key),
    pureCircuits.answerHash(answer),
    input.deadline,
    input.title.trim(),
    input.details.trim(),
    input.postedAt ?? postTime(),
  );
  return { id, tx };
}

/** How long a commitment gets to be proved, approved and landed before its delay starts to count. */
export const COMMIT_LANDING = 300n;
/** The least time to leave for a submission, which took up to 2.5 minutes to land (Q6). */
const SUBMIT_LANDING = 300n;
/** Block time can run behind this browser's clock by about this much. */
const CLOCK_LAG = 20n;

/**
 * A submission that lands after the deadline is rejected, but by then the poster
 * has seen it and can read the answer without paying. So don't start one late.
 */
export function assertTimeToSubmit(deadline: bigint, at: bigint = clockSeconds()): void {
  if (at + SUBMIT_LANDING > deadline) throw new Error("There isn't enough time left before the deadline to submit safely.");
}

const clockSeconds = () => BigInt(Math.floor(Date.now() / 1000));

/**
 * The solver's first step: commit to an answer, then wait until it can be
 * submitted. Without it, a poster could read the answer in the solver's pending
 * transaction, submit it first and keep the reward.
 *
 * It reuses a commitment that's already on the ledger, so a retry or a reload
 * doesn't pay for another one. Returns the time to pass to `submit`.
 */
export async function commitTo(
  state: { commitments: Iterable<{ digest: bigint; usableAt: bigint }>; commitDelay: bigint },
  digest: bigint,
  deadline: bigint,
  commit: (digest: bigint, usableAt: bigint) => Promise<unknown>,
  onWait?: (usableAt: bigint) => void,
): Promise<bigint> {
  let usableAt = clockSeconds() + state.commitDelay + COMMIT_LANDING;
  let made = false;
  for (const c of state.commitments) {
    // Anyone can add a copy with a later time, so take the earliest.
    if (c.digest === digest && c.usableAt <= usableAt) [usableAt, made] = [c.usableAt, true];
  }
  const checkTime = (at: bigint) => assertTimeToSubmit(deadline, at + CLOCK_LAG > clockSeconds() ? at + CLOCK_LAG : clockSeconds());
  checkTime(usableAt);
  if (!made) {
    // Another solver's commit landing first can get this one refused. Each try
    // names a new time, since the last one may be too close by now.
    usableAt = await retryRefused(async () => {
      const at = clockSeconds() + state.commitDelay + COMMIT_LANDING;
      checkTime(at);
      await commit(digest, at);
      return at;
    });
  }
  const ready = usableAt + CLOCK_LAG;
  const wait = ready - clockSeconds();
  if (wait > 0n) {
    onWait?.(usableAt);
    await new Promise((resolve) => setTimeout(resolve, Number(wait) * 1000));
    // The device may have slept, or the commit been slow.
    if (clockSeconds() > ready + 60n) assertTimeToSubmit(deadline);
  }
  return usableAt;
}

/**
 * Solve a bounty, in two transactions: commit to the answer, wait out the
 * board's delay, then submit. The second one checks the answer, stores it
 * encrypted to the poster, and pays the reward to `to`, the solver's wallet.
 * They need no NIGHT to spend, only DUST for fees.
 */
export async function submitAnswer(
  contract: PrivateBountiesContract,
  providers: PrivateBountiesProviders,
  address: ContractAddress,
  id: Uint8Array,
  answerText: string,
  to: UserAddressValue,
  onWait?: (usableAt: bigint) => void,
) {
  const answer = encodeAnswer(answerText);
  const base = await readPrivateState(providers, address);
  if (!base) throw new Error("No private state for this contract: rejoin it first.");
  const read = await providers.publicDataProvider.queryContractState(address);
  if (read === null) throw new Error("The indexer has no state for this contract.");
  const state = ledger(contractStateData(read));
  const usableAt = await commitTo(
    state,
    pureCircuits.commitmentFor(id, base.sk, answer),
    state.bounties.lookup(id).deadline,
    (digest, at) => contract.callTx.commit(digest, at),
    onWait,
  );
  // Read again: a backup may have been restored during the wait, and writing the
  // old copy back would lose its keys.
  const now = await readPrivateState(providers, address);
  if (!now || toHex(now.sk) !== toHex(base.sk)) throw new Error("This board's keys changed while waiting. Submit again to use the new ones.");
  await writePrivateState(providers, address, { ...now, answer });
  try {
    return await retryRefused(
      () => submit(contract, id, to, usableAt),
      undefined,
      async () => {
        const latest = await providers.publicDataProvider.queryContractState(address);
        return latest !== null && ledger(contractStateData(latest)).bounties.lookup(id).status !== Status.OPEN;
      },
    );
  } finally {
    await writePrivateState(providers, address, { ...now, answer: NO_ANSWER });
  }
}

/** Decrypt a solved bounty's delivery with this bounty's poster key. */
export async function readAnswer(
  state: Ledger,
  address: ContractAddress,
  id: Uint8Array,
  posterSeed: Uint8Array,
): Promise<string> {
  const key = await posterKeyFor(posterSeed, address, id);
  // A key that isn't the bounty's would decrypt to garbage without any error,
  // so check it against the public key first (second audit, S2).
  const mine = pureCircuits.posterPublicKey(key);
  const posted = state.bounties.lookup(id).posterPk;
  if (mine.x !== posted.x || mine.y !== posted.y) {
    throw new Error("This browser's key doesn't match the bounty's: it was posted from another seed");
  }
  return decodeAnswer(pureCircuits.decrypt(state.deliveries.lookup(id), key, id));
}

/**
 * Live view of the public ledger. The indexer pushes each new contract state
 * over its websocket, and the compiler-generated `ledger()` decodes it.
 */
export function ledger$(
  providers: PrivateBountiesProviders,
  address: ContractAddress,
): Observable<Ledger> {
  return providers.publicDataProvider
    .contractStateObservable(address, { type: "latest" })
    .pipe(map(({ value }) => ledger(contractStateData(value))));
}

// --- pure helpers (tested against the circuits) ---------------------------------

/** An answer is four field elements of 31 bytes each. */
export const ANSWER_BYTES = 124;

/**
 * Text to the four field elements the circuit hashes: its UTF-8 bytes, after
 * trimming surrounding whitespace, zero-padded to 124 bytes, 31 bytes per
 * element (big-endian), so every element is below 2^248.
 */
export function encodeAnswer(text: string): bigint[] {
  const bytes = new TextEncoder().encode(text.trim());
  if (bytes.length === 0) throw new Error("The answer is empty.");
  if (bytes.length > ANSWER_BYTES) {
    throw new Error(`The answer is ${bytes.length} bytes; at most ${ANSWER_BYTES} fit.`);
  }
  const padded = new Uint8Array(ANSWER_BYTES);
  padded.set(bytes);
  return [0, 1, 2, 3].map((i) =>
    padded.slice(i * 31, i * 31 + 31).reduce((acc, b) => (acc << 8n) | BigInt(b), 0n),
  );
}

/** The inverse of encodeAnswer. Throws when the elements aren't an encoded answer. */
export function decodeAnswer(m: bigint[]): string {
  if (m.length !== 4) throw new Error("An answer has four elements.");
  const out = new Uint8Array(ANSWER_BYTES);
  m.forEach((x, i) => {
    if (x < 0n || x >> 248n !== 0n) throw new Error("Not an encoded answer.");
    for (let j = 30; j >= 0; j--) {
      out[i * 31 + j] = Number(x & 0xffn);
      x >>= 8n;
    }
  });
  let end = out.length;
  while (end > 0 && out[end - 1] === 0) end--;
  return new TextDecoder("utf-8", { fatal: true }).decode(out.slice(0, end));
}

const PSEUDONYM_TYPE = new CompactTypeVector(4, new CompactTypeBytes(32));
const PSEUDONYM_DOMAIN = pad32("bounty:poster");

/** pseudonym.compact's `derive`: the `poster` value a bounty stores. */
export function posterPseudonym(address: ContractAddress, id: Uint8Array, sk: Uint8Array): Uint8Array {
  return persistentHash(PSEUDONYM_TYPE, [PSEUDONYM_DOMAIN, encodeContractAddress(address), id, sk]);
}

/** One row of the bounty board. */
export interface BountyView {
  id: Uint8Array;
  idHex: string;
  title: string;
  details: string;
  status: Status;
  /** Seconds since the Unix epoch. */
  deadline: bigint;
  /** When it was posted, in seconds since the Unix epoch, to within 15 minutes. */
  postedAt: bigint | null;
  target: bigint;
  /** The reward in STAR, kept after it's paid out or refunded. */
  reward: bigint;
  /** The wallet a refund goes back to, 32 bytes. */
  refundTo: Uint8Array;
  /** Posted from this browser's identity secret. */
  mine: boolean;
}

/** Every bounty on the ledger, newest deadline first. */
export function bountyViews(
  state: Ledger,
  address: ContractAddress,
  ps: PrivateBountiesPrivateState | null,
): BountyView[] {
  const rows: BountyView[] = [];
  for (const [id, b] of state.bounties) {
    const listing = state.listings.member(id) ? state.listings.lookup(id) : null;
    rows.push({
      id,
      idHex: toHex(id),
      title: listing?.title ?? "",
      details: listing?.details ?? "",
      status: b.status,
      deadline: b.deadline,
      postedAt: listing?.postedAt ?? null,
      target: b.target,
      reward: b.reward,
      refundTo: b.refundTo.bytes,
      mine: ps !== null && sameBytes(posterPseudonym(address, id, ps.sk), b.poster),
    });
  }
  return rows.sort((a, b) => (a.deadline === b.deadline ? 0 : a.deadline > b.deadline ? -1 : 1));
}

export type Action = "submit" | "refund" | "decrypt";

/**
 * Why `action` would fail right now, mirroring the circuit's asserts in
 * order; null when it would pass. `now` is in seconds: wall-clock time
 * stands in for block time, so a call right at the deadline can still go
 * either way on chain.
 */
export function actionError(
  action: Action,
  state: Ledger,
  view: BountyView,
  now: bigint,
  answerText?: string,
): string | null {
  if (!state.bounties.member(view.id)) return "No such bounty";
  if (action === "decrypt") {
    if (!view.mine) return "Only the poster can decrypt";
    return state.deliveries.member(view.id) ? null : "Nothing delivered yet";
  }
  if (view.status !== Status.OPEN) return "Bounty is closed";
  if (action === "refund") return now < view.deadline ? "Deadline has not passed" : null;
  if (now >= view.deadline) return "Deadline has passed";
  let answer: bigint[];
  try {
    answer = encodeAnswer(answerText ?? "");
  } catch (err: unknown) {
    return err instanceof Error ? err.message : String(err);
  }
  return pureCircuits.checkAnswer(answer, view.target) ? null : "Wrong answer";
}

/** NIGHT typed by the user, a whole number, in STAR; or null. */
export function parseNight(text: string): bigint | null {
  const n = parseAmount(text);
  return n === null ? null : n * STAR_PER_NIGHT;
}

/** A number typed by the user: a positive whole number below 2^64, or null. */
export function parseAmount(text: string): bigint | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const v = BigInt(text.trim());
  return v > 0n && v < 2n ** 64n ? v : null;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
