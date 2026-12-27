// Boards nobody can change (contract/deploy.ts), checked against the ledger's
// own rules in memory: transactions are validated and applied by ledger-v9,
// with signatures verified. Only fees and proofs are switched off.
import { describe, expect, it } from 'vitest';
import {
  ContractDeploy,
  ContractMaintenanceAuthority,
  ContractState,
  Intent,
  LedgerState,
  MaintenanceUpdate,
  ReplaceAuthority,
  Transaction,
  TransactionContext,
  WellFormedStrictness,
  sampleSigningKey,
  signData,
  signatureVerifyingKey,
  type UnprovenTransaction,
} from '@midnightntwrk/midnight-js-protocol/v9';
import { assertImmutable, immutableDeployTx, isImmutable } from '../../contract/deploy.js';

const NETWORK = 'undeployed';
const now = new Date();
const ttl = new Date(now.getTime() + 600_000);

// A bare contract: the rules under test are about the authority alone. (The
// compiled state has circuits without verifier keys, which Midnight.js adds at
// deploy time and the ledger insists on.)
const initialState = (): Uint8Array => new ContractState().serialize();

/** Validates and applies `tx` as a node would, less fees and proofs. */
function apply(state: LedgerState, tx: UnprovenTransaction): LedgerState {
  const strictness = new WellFormedStrictness();
  strictness.enforceBalancing = false;
  strictness.verifyNativeProofs = false;
  strictness.verifyContractProofs = false;
  strictness.enforceLimits = false;
  const verified = tx.eraseProofs().wellFormed(state, strictness, now);
  const seconds = BigInt(Math.floor(now.getTime() / 1000));
  const block = { secondsSinceEpoch: seconds, secondsSinceEpochErr: 30, parentBlockHash: '00'.repeat(32), lastBlockTime: seconds - 6n };
  const [next, result] = state.apply(verified, new TransactionContext(state, block));
  if (result.type !== 'success') throw new Error(`${result.type}: ${result.error}`);
  return next;
}

/** `key` tries to make itself the authority of `address`. */
function takeover(address: string, counter: bigint, key?: ReturnType<typeof sampleSigningKey>) {
  const mine = key ?? sampleSigningKey('schnorr');
  let update = new MaintenanceUpdate(
    address,
    [new ReplaceAuthority(new ContractMaintenanceAuthority([signatureVerifyingKey(mine)], 1, counter + 1n))],
    counter,
  );
  if (key) update = update.addSignature(0n, signData(key, update.dataToSign));
  return Transaction.fromParts(NETWORK, undefined, undefined, Intent.new(ttl).addMaintenanceUpdate(update));
}

describe('boards nobody can change (review F1)', () => {
  it('deploys with an empty authority, and the ledger refuses every update', async () => {
    const { address, tx } = immutableDeployTx(initialState(), NETWORK, ttl);
    const state = apply(LedgerState.blank(NETWORK), tx);
    const onChain = state.index(address)!;
    expect(onChain.maintenanceAuthority.committee).toHaveLength(0);
    expect(onChain.maintenanceAuthority.threshold).toBe(1);
    expect(isImmutable(onChain)).toBe(true);

    expect(() => apply(state, takeover(address, 0n))).toThrow(/does not meet required threshold/);
    expect(() => apply(state, takeover(address, 0n, sampleSigningKey('schnorr')))).toThrow(/does not correspond to a committee member/);
  });

  it('would accept the same update on a contract with a deployer key', async () => {
    // The control: without this, the test above could pass for the wrong reason.
    const key = sampleSigningKey('schnorr');
    const contract = ContractState.deserialize(initialState());
    contract.maintenanceAuthority = new ContractMaintenanceAuthority([signatureVerifyingKey(key)], 1, 0n);
    const deploy = new ContractDeploy(contract);
    let state = apply(LedgerState.blank(NETWORK), Transaction.fromParts(NETWORK, undefined, undefined, Intent.new(ttl).addDeploy(deploy)));
    expect(isImmutable(state.index(deploy.address)!)).toBe(false);
    state = apply(state, takeover(deploy.address, 0n, key));
    expect(state.index(deploy.address)!.maintenanceAuthority.counter).toBe(1n);
  });

  it('refuses to join a board with a key, or a zero threshold', async () => {
    const reader = (authority: ContractMaintenanceAuthority) => ({
      publicDataProvider: { queryContractState: async () => ({ contractState: { deserialize: () => ({ maintenanceAuthority: authority }) } }) },
    });
    const key = signatureVerifyingKey(sampleSigningKey('schnorr'));
    await expect(assertImmutable(reader(new ContractMaintenanceAuthority([], 1, 0n)), 'a')).resolves.toBeUndefined();
    await expect(assertImmutable(reader(new ContractMaintenanceAuthority([key], 1, 0n)), 'a')).rejects.toThrow(/can still change its rules/);
    await expect(assertImmutable(reader(new ContractMaintenanceAuthority([], 0, 0n)), 'a')).rejects.toThrow(/can still change its rules/);
  });
});
