// Boards nobody can change (contract/deploy.ts), checked against the ledger's
// own rules in memory: transactions are validated and applied by ledger-v9,
// with signatures verified. Only fees and proofs are switched off.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ContractDeploy,
  ContractMaintenanceAuthority,
  ContractOperation,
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
import { createUnprovenDeployTx, findDeployedContract, submitTx } from '@midnightntwrk/midnight-js-contracts';
import { SucceedEntirely } from '@midnightntwrk/midnight-js-types';
import { boardError, deployImmutable, immutableDeployTx, isImmutable, noAuthority } from '../../contract/deploy.js';

// Only deployImmutable's own steps are under test, not Midnight.js.
vi.mock('@midnightntwrk/midnight-js-contracts', () => ({ createUnprovenDeployTx: vi.fn(), findDeployedContract: vi.fn(), submitTx: vi.fn() }));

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

  it('refuses a board with a key, a zero threshold, or circuits that are not ours', () => {
    const board = (circuits: string[], authority = noAuthority()) => {
      const state = new ContractState();
      for (const c of circuits) state.setOperation(c, new ContractOperation());
      state.maintenanceAuthority = authority;
      return state;
    };
    const ours = ['postBounty', 'submit', 'refund'];
    const key = signatureVerifyingKey(sampleSigningKey('schnorr'));
    expect(boardError(board(ours), ours)).toBeNull();
    expect(boardError(board(ours, new ContractMaintenanceAuthority([key], 1, 0n)), ours)).toMatch(/can still change its rules/);
    expect(boardError(board(ours, new ContractMaintenanceAuthority([], 0, 0n)), ours)).toMatch(/can still change its rules/);
    // Our three circuits, and one more that could spend the escrow.
    expect(boardError(board([...ours, 'drain']), ours)).toMatch(/circuits aren't the ones/);
    expect(boardError(board(['postBounty', 'submit', 'drain']), ours)).toMatch(/circuits aren't the ones/);
  });

  describe('a deploy that landed', () => {
    const saved = new Map<string, unknown>();
    const providers = {
      midnightProvider: { submitTx: async () => 'tx' },
      config: { networkId: NETWORK },
      privateStateProvider: { forContract: (a: string) => ({ set: async (id: string, ps: unknown) => void saved.set(`${a}/${id}`, ps) }) },
    };
    const options = { compiledContract: {}, privateStateId: 'me' };
    beforeEach(() => {
      vi.useFakeTimers();
      saved.clear();
      vi.mocked(createUnprovenDeployTx).mockResolvedValue({
        public: { initialContractState: new ContractState() },
        private: { initialZswapState: { outputs: [] }, initialPrivateState: 'secret' },
      } as never);
      vi.mocked(submitTx).mockResolvedValue({ status: SucceedEntirely } as never);
      vi.mocked(submitTx).mockClear();
      vi.mocked(findDeployedContract).mockReset();
    });
    afterEach(() => void vi.useRealTimers());

    it('is opened again after a dropped connection', async () => {
      vi.mocked(findDeployedContract).mockRejectedValueOnce(new Error('indexer dropped')).mockResolvedValueOnce('board' as never);
      const deployed = deployImmutable(providers, options);
      await vi.runAllTimersAsync();
      expect(await deployed).toBe('board');
      expect(submitTx).toHaveBeenCalledTimes(1);
    });

    it('keeps its address and private state when it cannot be opened', async () => {
      vi.mocked(findDeployedContract).mockRejectedValue(new Error('indexer dropped'));
      const failed = deployImmutable(providers, options).catch((e: Error) => e);
      await vi.runAllTimersAsync();
      const [where] = [...saved.keys()];
      expect(saved.get(where!)).toBe('secret');
      expect((await failed as Error).message).toContain(`live at ${where!.split('/')[0]}`);
    });

    it("gives the address and keeps the keys when it was sent but hasn't shown up, and neither when it wasn't sent", async () => {
      vi.mocked(submitTx).mockImplementationOnce((async (p: typeof providers) => {
        await p.midnightProvider.submitTx();
        throw new Error('nothing yet');
      }) as never);
      const failed = (await deployImmutable(providers, options).catch((e: Error) => e)) as Error;
      const [where] = [...saved.keys()];
      expect(saved.get(where!)).toBe('secret');
      expect(failed.message).toContain(`try opening it in a few minutes: ${where!.split('/')[0]}`);
      vi.mocked(submitTx).mockRejectedValueOnce(new Error('User rejected'));
      await expect(deployImmutable(providers, options)).rejects.toThrow('User rejected');
    });
  });
});
