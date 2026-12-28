// The factor and signed-record templates (contract/bounty_factor.compact,
// contract/bounty_signed_record.compact). They work like the preimage one in
// ../ui's api file, with their own checker parameters and answers:
//
//   factor         N on chain; the answer is two factors [p, q, 0, 0], p < 2^64.
//   signed record  an issuer's key, a record type, a field and a threshold on
//                  chain; the answer is a record [type, f1, f2, f3] the issuer
//                  signed, and the signature is a second private input.
//
// Record types are an app convention: a type's name, as UTF-8, is the
// record's first element, and each type names its three fields. The contract
// only compares the first element with the bounty's.
import { findDeployedContract, type FoundContract } from "@midnightntwrk/midnight-js-contracts";
import { CompiledContract } from "@midnightntwrk/midnight-js-protocol/v9/compact-js";
import type { ContractAddress } from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import { toHex } from "@midnightntwrk/midnight-js-utils";
import { map, type Observable } from "rxjs";
import * as Factor from "../../../contract/managed/bounty_factor/contract/index.js";
import * as Signed from "../../../contract/managed/bounty_signed_record/contract/index.js";
import { assertSafeBoard, deployImmutable, type Template as BoardTemplate } from "../../../contract/deploy.js";
import { retryRefused, SETTLED } from "../../../contract/retry.js";
import { landedLate, withRoom } from "../../../contract/room.js";
import { cleanTitle } from "~/lib/sanitize";
import { posterKeyFor } from "../../../contract/keys.js";
import { signRecord } from "../../../contract/signing.js";
import { NO_ANSWER, NO_SIGNATURE, randomScalar, witnesses, type SchnorrSignature } from "../../../contract/witnesses.js";
import { PRIVATE_STATE_ID, type PrivateBountiesPrivateState } from "@/midnight/contract";
import type { UserAddressValue } from "@/lib/addresses";
import { contractStateData, type ContractProviders } from "@/midnight/providers";
import {
  alreadyPosted,
  listingError,
  MIN_REWARD,
  MIN_WINDOW,
  MAX_OPEN,
  COMMIT_DELAY,
  assertTimeToSubmit,
  clearLeftovers,
  clockSeconds,
  commitDelayError,
  commitTo,
  newPrivateState,
  PAST_DEADLINE,
  posterPseudonym,
  postTime,
  randomBytes32,
  ROOMY,
  SUBMIT_TRIES,
  Status,
} from "@/midnight/private-bounties-api";

export type Template = "factor" | "signed";
type FactorContract = Factor.Contract<PrivateBountiesPrivateState>;
type SignedContract = Signed.Contract<PrivateBountiesPrivateState>;
export type TemplateCircuits = (keyof FactorContract["provableCircuits"] | keyof SignedContract["provableCircuits"]) & string;
export type TemplateProviders = ContractProviders<TemplateCircuits>;
export type TemplateContract = FoundContract<FactorContract> | FoundContract<SignedContract>;
export type TemplateLedger = Factor.Ledger | Signed.Ledger;

export const TEMPLATES = {
  factor: {
    name: "Factor",
    zk: "managed/bounty_factor",
    compiled: CompiledContract.make("BountyFactorContract", Factor.Contract).pipe(
      CompiledContract.withWitnesses(witnesses),
      CompiledContract.withCompiledFileAssets("managed/bounty_factor"),
    ),
    ledger: Factor.ledger,
    board: {
      contract: new Factor.Contract(witnesses),
      ledger: Factor.ledger,
      args: (s) => [s.minReward, s.minWindow, s.commitDelay],
    } satisfies BoardTemplate<Factor.Ledger>,
  },
  signed: {
    name: "Signed record",
    zk: "managed/bounty_signed_record",
    compiled: CompiledContract.make("BountySignedRecordContract", Signed.Contract).pipe(
      CompiledContract.withWitnesses(witnesses),
      CompiledContract.withCompiledFileAssets("managed/bounty_signed_record"),
    ),
    ledger: Signed.ledger,
    board: {
      contract: new Signed.Contract(witnesses),
      ledger: Signed.ledger,
      args: (s) => [s.minReward, s.minWindow],
    } satisfies BoardTemplate<Signed.Ledger>,
  },
} as const;

export async function deployTemplate(t: Template, providers: TemplateProviders) {
  const deployed = await deployImmutable(providers, {
    compiledContract: TEMPLATES[t].compiled as never,
    privateStateId: PRIVATE_STATE_ID,
    initialPrivateState: newPrivateState(),
    args: [MIN_REWARD, MIN_WINDOW, ...(t === "factor" ? [COMMIT_DELAY] : [])],
  });
  const address = (deployed as { deployTxData: { public: { contractAddress: string } } }).deployTxData.public.contractAddress;
  return { contract: roomy(t, deployed as unknown as TemplateContract, providers, address), address };
}

const roomy = (t: Template, found: TemplateContract, providers: TemplateProviders, contractAddress: ContractAddress): TemplateContract =>
  withRoom(found, providers, { compiledContract: TEMPLATES[t].compiled, contractAddress, privateStateId: PRIVATE_STATE_ID }, t === "factor" ? ROOMY : ["submit"]);

/** Throws unless the contract is one this app deploys. Needs only an indexer. */
export async function checkTemplate(t: Template, providers: Pick<TemplateProviders, "publicDataProvider">, address: ContractAddress): Promise<void> {
  if (t === "factor") await assertSafeBoard(providers, TEMPLATES.factor.compiled, address, TEMPLATES.factor.board);
  else await assertSafeBoard(providers, TEMPLATES.signed.compiled, address, TEMPLATES.signed.board);
}

/** Join by address, reusing this browser's private state for it when there is one. */
export async function joinTemplate(t: Template, providers: TemplateProviders, address: ContractAddress): Promise<TemplateContract> {
  await checkTemplate(t, providers, address);
  const store = providers.privateStateProvider.forContract(address);
  const stored = await store.get(PRIVATE_STATE_ID);
  if (stored !== null) await clearLeftovers(store, stored);
  const found = await findDeployedContract(providers as never, {
    compiledContract: TEMPLATES[t].compiled as never,
    contractAddress: address,
    privateStateId: PRIVATE_STATE_ID,
    ...(stored === null ? { initialPrivateState: newPrivateState() } : {}),
  } as never);
  return roomy(t, found as unknown as TemplateContract, providers, address);
}

export async function readTemplateState(providers: TemplateProviders, address: ContractAddress): Promise<PrivateBountiesPrivateState | null> {
  return providers.privateStateProvider.forContract(address).get(PRIVATE_STATE_ID);
}

export function template$(t: Template, providers: TemplateProviders, address: ContractAddress): Observable<TemplateLedger> {
  return providers.publicDataProvider.contractStateObservable(address, { type: "latest" }).pipe(map(({ value }) => TEMPLATES[t].ledger(contractStateData(value))));
}

// ---- record types ----

export interface RecordType {
  name: string;
  fields: [string, string, string];
}

/** The record types the post form offers. Any other name works too, with numbered fields. */
export const RECORD_TYPES: RecordType[] = [
  { name: "Bank statement v1", fields: ["Amount", "Issued at", "Subject"] },
  { name: "Age attestation v1", fields: ["Age", "Issued at", "Subject"] },
  { name: "Contribution record v1", fields: ["Merged PRs", "Issued at", "Subject"] },
];

/** A type's name as the record's first element: its UTF-8 bytes, big-endian, at most 31. */
export function schemaTag(name: string): bigint {
  const bytes = new TextEncoder().encode(name.trim());
  if (bytes.length === 0 || bytes.length > 31) throw new Error("A record type's name is 1 to 31 bytes");
  return bytes.reduce((acc, b) => (acc << 8n) | BigInt(b), 0n);
}

/** The inverse of schemaTag, or null when the element isn't a readable name. */
export function schemaName(tag: bigint): string | null {
  const bytes: number[] = [];
  for (let x = tag; x > 0n; x >>= 8n) bytes.unshift(Number(x & 0xffn));
  try {
    // Shown inside sentences about what a proof checks. A name with hidden
    // characters isn't shown at all: cleaned up, it could pass for another type.
    const name = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
    return name !== "" && cleanTitle(name) === name ? name : null;
  } catch {
    return null;
  }
}

export function fieldNames(tag: bigint): [string, string, string] {
  const name = schemaName(tag);
  return RECORD_TYPES.find((t) => t.name === name)?.fields ?? ["Field 1", "Field 2", "Field 3"];
}

// ---- signed records, as files an issuer hands a holder ----

export interface SignedRecord {
  record: bigint[];
  issuerPk: { x: bigint; y: bigint };
  signature: SchnorrSignature;
}

const FILE_KIND = "private-bounties/signed-record";

export function recordToFile(r: SignedRecord): string {
  const s = (x: bigint) => x.toString();
  return JSON.stringify(
    {
      kind: FILE_KIND,
      v: 1,
      type: schemaName(r.record[0]!) ?? undefined,
      record: r.record.map(s),
      issuer: { x: s(r.issuerPk.x), y: s(r.issuerPk.y) },
      signature: { announcement: { x: s(r.signature.announcement.x), y: s(r.signature.announcement.y) }, response: s(r.signature.response) },
    },
    null,
    2,
  );
}

export function recordFromFile(text: string): SignedRecord {
  let o: {
    kind?: unknown;
    record?: unknown;
    issuer?: { x?: unknown; y?: unknown };
    signature?: { announcement?: { x?: unknown; y?: unknown }; response?: unknown };
  };
  try {
    o = JSON.parse(text) as typeof o;
  } catch {
    throw new Error("That isn't a signed-record file");
  }
  const num = (v: unknown): bigint => {
    if (typeof v !== "string" || !/^\d+$/.test(v)) throw new Error("That signed-record file is damaged");
    return BigInt(v);
  };
  if (o.kind !== FILE_KIND || !Array.isArray(o.record) || o.record.length !== 4) throw new Error("That isn't a signed-record file");
  const point = (p?: { x?: unknown; y?: unknown }) => {
    const at = { x: num(p?.x), y: num(p?.y) };
    // The circuits crash on a point off the curve, with an unreadable error.
    if (!onCurve(at)) throw new Error("That signed-record file is damaged");
    return at;
  };
  return {
    record: o.record.map(num),
    issuerPk: point(o.issuer),
    signature: { announcement: point(o.signature?.announcement), response: num(o.signature?.response) },
  };
}

/** The field the circuits compute in: BLS12-381's scalar field. */
const FIELD = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;

/** Whether a point is on Jubjub: -x² + y² = 1 + d·x²·y², with d = -10240/10241. */
export function onCurve({ x, y }: { x: bigint; y: bigint }): boolean {
  if (x >= FIELD || y >= FIELD) return false;
  const [xx, yy] = [(x * x) % FIELD, (y * y) % FIELD];
  return ((yy - xx - 1n) * 10241n + 10240n * ((xx * yy) % FIELD)) % FIELD === 0n;
}

/** An issuer key pair, made in this browser. */
export function newIssuerKey(): { sk: bigint; pk: { x: bigint; y: bigint } } {
  const sk = randomScalar();
  return { sk, pk: Signed.pureCircuits.publicKey(sk) };
}

export function issuerPublicKey(sk: bigint): { x: bigint; y: bigint } {
  return Signed.pureCircuits.publicKey(sk);
}

/** Issue a signed record: [type, f1, f2, f3], each field below 2^64. */
export async function issueRecord(sk: bigint, type: string, fields: [bigint, bigint, bigint]): Promise<SignedRecord> {
  if (fields.some((f) => f < 0n || f >= 2n ** 64n)) throw new Error("Each field is a whole number below 2^64");
  const record = [schemaTag(type), ...fields];
  return { record, issuerPk: issuerPublicKey(sk), signature: await signRecord(sk, record) };
}

/** An issuer key as one string to copy, and back. */
export const pointText = (p: { x: bigint; y: bigint }) => `${p.x.toString(16)}:${p.y.toString(16)}`;
export function pointFromText(text: string): { x: bigint; y: bigint } | null {
  const m = /^([0-9a-f]+):([0-9a-f]+)$/i.exec(text.trim());
  return m ? { x: BigInt(`0x${m[1]}`), y: BigInt(`0x${m[2]}`) } : null;
}

// ---- the board ----

export interface TemplateView {
  template: Template;
  id: Uint8Array;
  idHex: string;
  title: string;
  details: string;
  status: Status;
  deadline: bigint;
  postedAt: bigint | null;
  /** In STAR. */
  reward: bigint;
  /** The wallet a refund goes back to, 32 bytes. */
  refundTo: Uint8Array;
  mine: boolean;
  /** factor: N. */
  n?: bigint;
  /** signed: what a record must show. */
  rule?: { issuerPk: { x: bigint; y: bigint }; schema: bigint; field: number; threshold: bigint };
}

export function templateViews(t: Template, state: TemplateLedger, address: ContractAddress, ps: PrivateBountiesPrivateState | null): TemplateView[] {
  const rows: TemplateView[] = [];
  for (const [id, b] of state.bounties) {
    const listing = state.listings.member(id) ? state.listings.lookup(id) : null;
    const base: TemplateView = {
      template: t,
      id,
      idHex: toHex(id),
      title: listing?.title ?? "",
      details: listing?.details ?? "",
      status: b.status as unknown as Status,
      deadline: b.deadline,
      postedAt: listing?.postedAt ?? null,
      reward: b.reward,
      refundTo: b.refundTo.bytes,
      mine: ps !== null && same(posterPseudonym(address, id, ps.sk), b.poster),
    };
    if (t === "factor") base.n = (b as Factor.Bounty).target;
    else {
      const s = b as Signed.Bounty;
      base.rule = { issuerPk: s.issuerPk, schema: s.schema, field: Number(s.field), threshold: s.threshold };
    }
    rows.push(base);
  }
  return rows;
}

// ---- answers ----

/** Two factors typed by a solver, as the checker wants them: the smaller first. */
export function factorAnswer(a: string, b: string): bigint[] {
  if (!/^\d+$/.test(a.trim()) || !/^\d+$/.test(b.trim())) throw new Error("Enter two whole numbers");
  let p = BigInt(a.trim());
  let q = BigInt(b.trim());
  if (p > q) [p, q] = [q, p];
  return [p, q, 0n, 0n];
}

/**
 * Why submitting `answer` would fail right now, mirroring the circuit in
 * order, or null. For a signed record the signature is checked in the proof;
 * here only that it was made by this bounty's issuer key, which the file
 * names, and the threshold.
 */
export function templateSubmitError(v: TemplateView, now: bigint, answer: bigint[] | null, issuerPk?: { x: bigint; y: bigint }): string | null {
  if (v.status !== Status.OPEN) return "Bounty is closed";
  if (now >= v.deadline) return "Deadline has passed";
  if (!answer) return "Enter an answer";
  if (v.template === "factor") {
    const [p, q] = answer as [bigint, bigint];
    if (p <= 1n || q <= 1n) return "Neither factor can be 1";
    if (p >= 2n ** 64n || q >= 2n ** 128n) return "A factor is too large";
    return p * q === v.n ? null : "Wrong answer";
  }
  const r = v.rule!;
  if (answer[0] !== r.schema) return "Wrong record type";
  if (!issuerPk || issuerPk.x !== r.issuerPk.x || issuerPk.y !== r.issuerPk.y) return "Not signed by this bounty's issuer";
  return Signed.pureCircuits.meetsThreshold(answer, BigInt(r.field), r.threshold) ? null : "Wrong answer";
}

export function templateRefundError(v: TemplateView, now: bigint): string | null {
  if (v.status !== Status.OPEN) return "Bounty is closed";
  return now < v.deadline ? "Deadline has not passed" : null;
}

// ---- calls ----

export interface TemplatePost {
  title: string;
  details: string;
  /** In STAR. */
  reward: bigint;
  deadline: bigint;
  postedAt?: bigint;
  /** As NewBounty's: the same for every try at one post. */
  salt?: Uint8Array;
  n?: bigint;
  rule?: { issuerPk: { x: bigint; y: bigint }; schema: bigint; field: number; threshold: bigint };
}

export function templatePostError(t: Template, state: TemplateLedger, p: TemplatePost, now: bigint): string | null {
  const text = listingError(p.title, p.details);
  if (text) return text;
  const old = "commitDelay" in state ? commitDelayError(state) : null;
  if (old) return old;
  if (t === "factor") {
    if (p.n === undefined || p.n < 4n) return "N must be at least 4";
    if (p.n >= 2n ** 128n) return "N must be below 2^128";
  } else {
    if (!p.rule) return "Say what the record must show";
    if (p.rule.field < 1 || p.rule.field > 3) return "Field must be 1 to 3";
    if (p.rule.threshold < 0n || p.rule.threshold >= 2n ** 64n) return "The threshold is a whole number below 2^64";
  }
  const postedAt = p.postedAt ?? postTime(Number(now) * 1000);
  if (p.deadline < postedAt + state.minWindow) return "Deadline is too soon";
  if (p.deadline > postedAt + MAX_OPEN) return "Deadline is too far away";
  if (p.reward < state.minReward) return "Reward is below the minimum";
  if (p.reward <= 0n) return "Reward has no value";
  return null;
}

/** `refundTo` is the poster's wallet, where an unsolved bounty's reward goes back. */
export async function postTemplate(t: Template, contract: TemplateContract, providers: TemplateProviders, address: ContractAddress, p: TemplatePost, refundTo: UserAddressValue) {
  const ps = await readTemplateState(providers, address);
  if (!ps?.posterSeed) throw new Error("This browser has no poster seed for this contract: rejoin it first.");
  const salt = p.salt ?? randomBytes32();
  const id = Factor.pureCircuits.bountyIdFor(salt, ps.sk);
  const key = await posterKeyFor(ps.posterSeed, address, id);
  const posterPk = Factor.pureCircuits.posterPublicKey(key);
  const postedAt = p.postedAt ?? postTime();
  const tx = await (
    t === "factor"
      ? (contract as FoundContract<FactorContract>).callTx.postBounty(salt, p.reward, refundTo, posterPk, p.n!, p.deadline, p.title.trim(), p.details.trim(), postedAt)
      : (contract as FoundContract<SignedContract>).callTx.postBounty(
          salt,
          p.reward,
          refundTo,
          posterPk,
          p.rule!.issuerPk,
          p.rule!.schema,
          BigInt(p.rule!.field),
          p.rule!.threshold,
          p.deadline,
          p.title.trim(),
          p.details.trim(),
          postedAt,
        )
  ).catch(alreadyPosted);
  return { id, tx };
}

/**
 * Solve. Factors are committed to first, as in submitAnswer. A signed record
 * isn't: its signature never leaves this device, so a poster who reads a
 * pending record still can't submit it.
 *
 * The answer (and a record's signature) go into private state for the call only.
 */
export async function submitTemplate(
  contract: TemplateContract,
  providers: TemplateProviders,
  address: ContractAddress,
  v: TemplateView,
  answer: bigint[],
  signature: SchnorrSignature = NO_SIGNATURE,
  /** The solver's wallet, which the reward is paid to. */
  to: UserAddressValue,
  onWait?: (usableAt: bigint) => void,
  /** Called before each resend. */
  onAgain?: () => void,
) {
  const base = await readTemplateState(providers, address);
  if (!base) throw new Error("No private state for this contract: rejoin it first.");
  const write = async (s: PrivateBountiesPrivateState) => {
    await providers.privateStateProvider.forContract(address).set(PRIVATE_STATE_ID, s);
  };
  assertTimeToSubmit(v.deadline);
  let submit = () => (contract as FoundContract<SignedContract>).callTx.submit(v.id, to);
  if (v.template === "factor") {
    const factor = contract as FoundContract<FactorContract>;
    const read = await providers.publicDataProvider.queryContractState(address);
    if (read === null) throw new Error("The indexer has no state for this contract.");
    const state = Factor.ledger(contractStateData(read));
    const old = commitDelayError(state);
    if (old) throw new Error(old);
    const usableAt = await commitTo(
      state,
      Factor.pureCircuits.commitmentFor(v.id, base.sk, answer),
      v.deadline,
      (digest, at) => factor.callTx.commit(digest, at),
      onWait,
      onAgain,
    );
    submit = () => factor.callTx.submit(v.id, to, usableAt) as never;
  }
  const now = await readTemplateState(providers, address);
  if (!now || toHex(now.sk) !== toHex(base.sk)) throw new Error("This board's keys changed while waiting. Submit again to use the new ones.");
  await write({ ...now, answer, signature });
  try {
    return await retryRefused(submit, {
      tries: SUBMIT_TRIES,
      onAgain,
      landed: () => landedLate(contract, "submit", v.id),
      closed: async () => {
        if (clockSeconds() >= v.deadline) return PAST_DEADLINE;
        const latest = await providers.publicDataProvider.queryContractState(address);
        if (latest === null) return null;
        // Both contracts keep a bounty's status the same way, but not the rest of it.
        const { bounties } = (v.template === "factor" ? Factor : Signed).ledger(contractStateData(latest));
        return bounties.lookup(v.id).status !== Status.OPEN ? SETTLED : null;
      },
    });
  } finally {
    await write({ ...now, answer: NO_ANSWER, signature: NO_SIGNATURE });
  }
}

/** Anyone can send it; the NIGHT only goes back to the poster's wallet. */
export const refundTemplate = (contract: TemplateContract, v: TemplateView) => (contract as FoundContract<FactorContract>).callTx.refund(v.id);

/** The poster decrypts what the solver delivered: the factors, or the record. */
export async function readTemplateAnswer(state: TemplateLedger, address: ContractAddress, v: TemplateView, posterSeed: Uint8Array): Promise<bigint[]> {
  const key = await posterKeyFor(posterSeed, address, v.id);
  const mine = Factor.pureCircuits.posterPublicKey(key);
  const posted = state.bounties.lookup(v.id).posterPk;
  if (mine.x !== posted.x || mine.y !== posted.y) throw new Error("This browser's key doesn't match the bounty's: it was posted from another seed");
  return Factor.pureCircuits.decrypt(state.deliveries.lookup(v.id), key, v.id);
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
