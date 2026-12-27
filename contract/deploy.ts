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
  ContractState,
  Intent,
  Transaction,
  type UnprovenTransaction,
} from '@midnightntwrk/midnight-js-protocol/v9';
import { LedgerTransaction, SucceedEntirely } from '@midnightntwrk/midnight-js-types';

/** The authority nobody can use. */
export const noAuthority = (): ContractMaintenanceAuthority => new ContractMaintenanceAuthority([], 1, 0n);

/** Whether a contract's circuits are fixed for good. */
export function isImmutable(state: { maintenanceAuthority: { committee: readonly unknown[]; threshold: number } }): boolean {
  const { committee, threshold } = state.maintenanceAuthority;
  return committee.length === 0 && threshold > 0;
}

/**
 * Throws unless the contract at `address` is immutable. Check it before
 * joining a board: an empty committee can never be replaced, so once is enough.
 */
export async function assertImmutable(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  providers: { publicDataProvider: { queryContractState: (address: string) => Promise<any> } },
  address: string,
): Promise<void> {
  const read = await providers.publicDataProvider.queryContractState(address);
  if (read === null) throw new Error('No contract at this address');
  if (!isImmutable(read.contractState.deserialize({ v9: ContractState }))) {
    throw new Error("Whoever deployed this board can still change its rules, so rewards on it aren't safe. Join one deployed with this app.");
  }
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
  const result = await submitTx(providers, { unprovenTx: LedgerTransaction.seal('v9', 'Unproven', tx) });
  if (result.status !== SucceedEntirely) throw new Error(`The deploy of ${address} failed: ${result.status}`);

  const privateState =
    options.privateStateId === undefined
      ? {}
      : { privateStateId: options.privateStateId, initialPrivateState: draft.private.initialPrivateState };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (findDeployedContract as any)(providers, { compiledContract: options.compiledContract, contractAddress: address, ...privateState });
}
