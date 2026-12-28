// Calls that leave room in their cost limit, so other people's entries can't
// stop them from landing.
//
// A call carries a limit on what it may cost, and is refused above it. The
// default is the cost when it was made plus 20% (ledger-v9's
// partitionTranscripts), which a few new entries on a small board can exceed.
// A poster can read the answer in a pending submission, so they could add
// entries to stop it and never pay (fourth and fifth audits, H1).
//
// The limit is an ordinary field, but the proof covers it, so it's raised
// before proving. The fee is charged on the limit, not on what the call uses:
// on a devnet a submission paid 0.26 DUST with the default, 1.05 with ROOM and
// 2.27 with RESEND_ROOM. So the first try asks for less, and only a resend asks for more.
//
// Runs in the browser too: no node: imports.

import { createUnprovenCallTx, submitTx } from '@midnightntwrk/midnight-js-contracts';
import {
  ContractCallPrototype,
  ContractState,
  Intent,
  Transaction,
  communicationCommitmentRandomness,
  type RunningCost,
  type UnprovenTransaction,
} from '@midnightntwrk/midnight-js-protocol/v9';
import { LedgerTransaction, SucceedEntirely, encodeContractKeyLocation, hashVerifierKey } from '@midnightntwrk/midnight-js-types';
import { UNCHECKED, didNotLand } from './retry.js';

/** How far above the default a limit goes: a factor on time, and more bytes written. */
export interface Room {
  time: bigint;
  bytes: bigint;
}

/**
 * Measured in memory: 60 later posts and commits, with IDs as they fall, took
 * a submission to 1.44 times the default read limit, 1.14 times the compute
 * limit and 1,934 bytes over the bytes written.
 */
export const ROOM: Room = { time: 2n, bytes: 3_000n };
/**
 * An ID picked to land next to the target's adds roughly 550 bytes or more,
 * and each step closer takes 16 times as much searching. The time stays at
 * twice the default: a call's guaranteed part has a ceiling of its own.
 */
export const RESEND_ROOM: Room = { time: 2n, bytes: 8_000n };

export const withLimit = (gas: RunningCost, room: Room): RunningCost => ({
  readTime: gas.readTime * room.time,
  computeTime: gas.computeTime * room.time,
  bytesWritten: gas.bytesWritten + room.bytes,
  // A call must delete at least what it declares, and that can shrink as a map grows.
  bytesDeleted: 0n,
});

/* eslint-disable @typescript-eslint/no-explicit-any -- the four contracts' types differ, and only their shared shape is used */

/** The call in `draft` (from createUnprovenCallTx), rebuilt with a raised limit. */
export function withRaisedLimit(draft: any, state: ContractState, networkId: string, room: Room): UnprovenTransaction {
  const old = draft.private.unprovenTx.deserialize({ v9: Transaction }) as UnprovenTransaction;
  const [intent, ...others] = [...(old.intents?.values() ?? [])];
  const [call, ...more] = draft.calls;
  // Our calls move NIGHT, never shielded coins, and call no other contract. Anything else would be lost here.
  if (!intent || others.length > 0 || more.length > 0 || old.guaranteedOffer || (old.fallibleOffer?.size ?? 0) > 0) {
    throw new Error("This call has parts its cost limit can't be raised with");
  }
  const op = state.operation(call.circuitId);
  if (!op?.verifierKey) throw new Error(`The contract has no ${String(call.circuitId)} circuit`);
  const raised = (t: any) => (t === undefined ? undefined : { ...t, gas: withLimit(t.gas, room) });
  const [guaranteed, fallible] = call.public.partitionedTranscript;
  const next = Intent.new(intent.ttl).addCall(
    new ContractCallPrototype(
      call.contractAddress,
      call.circuitId,
      op,
      raised(guaranteed),
      raised(fallible),
      call.private.privateTranscriptOutputs,
      call.private.input,
      call.private.output,
      communicationCommitmentRandomness(),
      encodeContractKeyLocation({
        contractAddress: String(call.contractAddress),
        circuitId: String(call.circuitId),
        verifierKeyHash: hashVerifierKey(op.verifierKey),
      } as any),
    ),
  );
  next.guaranteedUnshieldedOffer = intent.guaranteedUnshieldedOffer;
  next.fallibleUnshieldedOffer = intent.fallibleUnshieldedOffer;
  return Transaction.fromPartsRandomized(networkId, undefined, undefined, next);
}

/** What was sent by a contract handle's roomy calls, to look for later. */
const lookups = new WeakMap<object, (circuit: string, args: unknown[]) => Promise<any>>();

const text = (x: unknown): string =>
  x instanceof Uint8Array ? Array.from(x, (b) => b.toString(16).padStart(2, '0')).join('') : String(x);
/** A circuit's first argument names what it acts on: the bounty's ID, or a commitment. */
const about = (circuit: string, args: unknown[]) => `${circuit}:${text(args[0])}`;

/**
 * The same contract handle, with `circuits` called through a raised limit. Use
 * it for calls someone else could want to stop. A call that didn't land asks
 * for more room the next time.
 *
 * Unlike callTx, it doesn't save the private state a call ends with: none of
 * our circuits change it.
 */
export function withRoom<F extends { callTx: object }>(
  found: F,
  providers: any,
  target: { compiledContract: any; contractAddress: string; privateStateId: string },
  circuits: readonly string[],
): F {
  /** Transactions that went out and weren't seen to land. */
  const sent = new Map<string, string[]>();
  const stopped = new Set<string>();

  const call = async (circuit: string, args: unknown[]) => {
    const key = about(circuit, args);
    let txId: string | undefined;
    let refusal: unknown;
    const midnightProvider = Object.create(providers.midnightProvider);
    midnightProvider.submitTx = async (tx: unknown) => {
      try {
        txId = await providers.midnightProvider.submitTx(tx);
        return txId;
      } catch (err) {
        refusal = err;
        throw err;
      }
    };
    try {
      const draft: any = await (createUnprovenCallTx as any)(providers, { ...target, circuitId: circuit, args });
      const read = await providers.publicDataProvider.queryContractState(target.contractAddress);
      if (read === null) throw new Error('The indexer has no state for this contract');
      const tx = withRaisedLimit(draft, read.contractState.deserialize({ v9: ContractState }), providers.config.networkId, stopped.has(key) ? RESEND_ROOM : ROOM);
      const landed: any = await submitTx({ ...providers, midnightProvider }, { unprovenTx: LedgerTransaction.seal('v9', 'Unproven', tx), circuitId: circuit } as any);
      if (landed.status !== SucceedEntirely) throw new Error(`The ${circuit} call was recorded on chain with status '${landed.status}'`);
      sent.delete(key);
      stopped.delete(key);
      return { public: { ...draft.public, ...landed }, private: draft.private };
    } catch (raw) {
      let err: unknown = raw;
      // Midnight.js leaves the wallet's code out of its error, and with it whether the user said no.
      if (refusal !== undefined) err = new Error((raw as Error).message, { cause: refusal });
      // It went out, and then something else failed, such as the indexer.
      else if (txId !== undefined && !didNotLand(raw)) err = new Error(UNCHECKED, { cause: raw });
      if (txId !== undefined) sent.set(key, [...(sent.get(key) ?? []), txId]);
      if (didNotLand(err)) stopped.add(key);
      throw err;
    }
  };

  const callTx: any = { ...found.callTx };
  for (const c of circuits) callTx[c] = (...args: unknown[]) => call(c, args);
  const roomy = { ...found, callTx };
  lookups.set(roomy, async (circuit, args) => {
    for (const id of sent.get(about(circuit, args)) ?? []) {
      const landed = await providers.publicDataProvider.watchForTxData(id, { maxWaitMs: 5_000 }).catch(() => null);
      if (landed?.status === SucceedEntirely) return { public: landed };
    }
    return null;
  });
  return roomy;
}

/** The result of an earlier try of this call, if it landed after all. For retryRefused's `landed`. */
export const landedLate = (contract: object, circuit: string, ...args: unknown[]): Promise<any> =>
  lookups.get(contract)?.(circuit, args) ?? Promise.resolve(null);
