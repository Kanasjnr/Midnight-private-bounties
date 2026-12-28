// Deploys a board nobody can change afterwards.
//
// Midnight.js's deployContract makes the deployer the contract's maintenance
// authority: one key that can replace any circuit, and so take the rewards the
// contract holds. A board has to be trusted by people who don't know its
// deployer, so we deploy it with an empty committee and a threshold of 1, which
// no set of signatures can meet. (A threshold of 0 would let anyone in.)
//
// The authority is empty from the first block, so there is no moment when a
// deployer holds the key, and only one transaction to approve. The cost: a
// board can't be upgraded. A new toolchain means deploying a new one.
//
// Runs in the browser too: no node: imports.

import {
  createUnprovenDeployTx,
  findDeployedContract,
  submitTx,
} from '@midnightntwrk/midnight-js-contracts';
import {
  ContractDeploy,
  ContractMaintenanceAuthority,
  ContractOperation,
  ContractState,
  Intent,
  Transaction,
  type UnprovenTransaction,
} from '@midnightntwrk/midnight-js-protocol/v9';
import {
  ContractState as RuntimeContractState,
  createConstructorContext,
  type ChargedState,
} from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { ContractExecutable } from '@midnightntwrk/midnight-js-protocol/v9/compact-js';
import { LedgerTransaction, SucceedEntirely } from '@midnightntwrk/midnight-js-types';

/** The authority nobody can use. */
export const noAuthority = (): ContractMaintenanceAuthority => new ContractMaintenanceAuthority([], 1, 0n);

/** Whether a contract's circuits are fixed for good. */
export function isImmutable(state: { maintenanceAuthority: { committee: readonly unknown[]; threshold: number } }): boolean {
  const { committee, threshold } = state.maintenanceAuthority;
  return committee.length === 0 && threshold > 0;
}

/**
 * Why rewards on a contract wouldn't be safe, or null if they would. A deployer
 * writes the whole deploy, so nothing in it can be assumed: besides an upgrade
 * key, it can carry an extra circuit that spends the escrow, or a second
 * verifier key under a circuit's older version. findDeployedContract notices
 * neither, as it only compares the current key of the circuits it is given.
 */
export function boardError(state: ContractState, circuits: readonly string[]): string | null {
  if (!isImmutable(state)) return "Whoever deployed this board can still change its rules, so rewards on it aren't safe.";
  const names = state.operations();
  if (names.length !== circuits.length || !circuits.every((c) => names.includes(c))) {
    return "This board's circuits aren't the ones this app knows, so rewards on it aren't safe.";
  }
  for (const c of circuits) {
    const deployed = state.operation(c)!;
    const expected = new ContractOperation();
    if (deployed.verifierKey !== undefined) expected.verifierKey = deployed.verifierKey;
    if (!sameBytes(expected.serialize(), deployed.serialize())) {
      return `This board's ${c} circuit has a second verifier key, so rewards on it aren't safe.`;
    }
  }
  return null;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** How to run a template's constructor again from the settings a board shows. */
export interface Template<L> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  contract: { initialState(ctx: any, ...args: any[]): Promise<{ currentContractState: { data: ChargedState } }> };
  ledger: (data: ChargedState) => L;
  /** The constructor's arguments, read back from the ledger. */
  args: (state: L) => unknown[];
}

/**
 * Throws unless the contract at `address` is one this template deploys: nobody
 * can change it, it has exactly the template's circuits, and it started in the
 * state the template's constructor makes. A deployer writes that state freely,
 * so it could otherwise hold bounties whose escrow is smaller than the reward
 * they show, or a setting stored in a shape that decodes here but fails every
 * payout proof (third audit). Rerunning the constructor also repeats its limits.
 *
 * Call it before findDeployedContract, which then checks the verifier keys.
 * Once is enough, because the contract can't change. Returns the state it
 * started in, for the settings.
 */
export async function assertSafeBoard<L>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providers: { publicDataProvider: { queryDeployContractState: (address: string) => Promise<any> } },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  compiledContract: any,
  address: string,
  template: Template<L>,
): Promise<L> {
  const read = await providers.publicDataProvider.queryDeployContractState(address);
  if (read === null) throw new Error('No contract at this address');
  const state: ContractState = read.contractState.deserialize({ v9: ContractState });
  const error = boardError(state, ContractExecutable.make(compiledContract).getProvableCircuitIds() as string[]);
  if (error !== null) throw new Error(error);
  const { data } = RuntimeContractState.deserialize(state.serialize());
  const settings = await startingState(data, template);
  if (settings === null) {
    throw new Error("This board didn't start empty, or its settings aren't ones this app allows, so rewards on it aren't safe.");
  }
  return settings;
}

/** The decoded state if `data` is exactly what the template's constructor makes, else null. */
export async function startingState<L>(data: ChargedState, template: Template<L>): Promise<L | null> {
  try {
    const settings = template.ledger(data);
    // Our constructors use neither the caller's key nor their private state.
    const context = createConstructorContext({}, '00'.repeat(32));
    const expected = await template.contract.initialState(context, ...template.args(settings));
    return sameBytes(dataBytes(data), dataBytes(expected.currentContractState.data)) ? settings : null;
  } catch {
    return null; // it doesn't decode, or the constructor refuses the settings
  }
}

function dataBytes(data: ChargedState): Uint8Array {
  const state = new RuntimeContractState();
  state.data = data;
  return state.serialize();
}

/** A deploy transaction for `initialState`, with its authority emptied. */
export function immutableDeployTx(
  initialState: Uint8Array,
  networkId: string,
  ttl: Date,
): { address: string; tx: UnprovenTransaction } {
  const state = ContractState.deserialize(initialState);
  state.maintenanceAuthority = noAuthority();
  const deploy = new ContractDeploy(state);
  return {
    address: deploy.address,
    tx: Transaction.fromParts(networkId, undefined, undefined, Intent.new(ttl).addDeploy(deploy)),
  };
}

/**
 * deployContract, but with no maintenance authority. Takes the same options and
 * returns the found contract. The constructor must not create coins (ours
 * don't): their outputs would be missing from the rebuilt transaction.
 */
export async function deployImmutable(
  // The callers' provider and contract types differ per template.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providers: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  options: { compiledContract: any; args?: any[]; privateStateId?: string; initialPrivateState?: unknown },
) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const draft: any = await (createUnprovenDeployTx as any)(providers, options);
  if (draft.private.initialZswapState.outputs.length > 0) throw new Error('This constructor creates coins, which deployImmutable does not support');
  const ttlSeconds: number = providers.config.ttlSeconds ?? 3600;
  const { address, tx } = immutableDeployTx(
    draft.public.initialContractState.serialize(),
    providers.config.networkId,
    new Date(Date.now() + ttlSeconds * 1000),
  );
  // The keys go first: if the wait below gives up and the deploy lands later,
  // the board can still be opened with them.
  const { privateStateId } = options;
  if (privateStateId !== undefined) {
    await providers.privateStateProvider.forContract(address).set(privateStateId, draft.private.initialPrivateState);
  }
  let sent = false;
  const midnightProvider = Object.create(providers.midnightProvider);
  midnightProvider.submitTx = async (t: unknown) => {
    const txId = await providers.midnightProvider.submitTx(t);
    sent = true;
    return txId;
  };
  const result = await submitTx({ ...providers, midnightProvider }, { unprovenTx: LedgerTransaction.seal('v9', 'Unproven', tx) }).catch((cause: unknown) => {
    if (!sent) throw cause;
    throw new Error(`The new contract was sent, but hasn't shown up yet. Before making another, try opening it in a few minutes: ${address}`, { cause });
  });
  if (result.status !== SucceedEntirely) throw new Error(`The deploy of ${address} failed: ${result.status}`);

  // The board exists from here on, so nothing below may lose its address.
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return await retry<any>(() =>
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (findDeployedContract as any)(providers, {
        compiledContract: options.compiledContract,
        contractAddress: address,
        ...(privateStateId === undefined ? {} : { privateStateId }),
      }),
    );
  } catch (cause) {
    throw new Error(`The contract is live at ${address}, but opening it failed. Join it by that address instead of deploying again.`, { cause });
  }
}

/** Tries `run` three times, waiting two seconds in between. */
async function retry<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
  }
}
