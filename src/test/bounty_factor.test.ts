// Devnet test for the factoring bounty: a solver who knows p and q is paid in
// one transaction, and the poster decrypts the factors from the chain. The
// escrow, race and refund behaviour is shared with bounty_preimage and tested
// there.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomBytes } from 'node:crypto';
import { deployContract, submitCallTx } from '@midnightntwrk/midnight-js-contracts';
import { type ContractAddress } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import {
  encryptionKeys,
  freshCoin,
  mintNonce,
  recipientOf,
  shieldedBalance,
  tokenColor,
  waitForShieldedBalance,
  type TokenColor,
} from './coins.js';
import type { EnvironmentConfiguration } from '@midnightntwrk/testkit-js';
import pino from 'pino';
import { WebSocket } from 'ws';

import { getConfig } from '../config.js';
import { retryRefused } from '../../contract/retry.js';
import { MidnightWalletProvider, resolveWallet, syncWallet, waitForNightThenDust } from '../wallet.js';
import { buildProviders, ledgerState, type BountyProviders } from '../providers.js';
import {
  BountyFactorContract,
  CompiledBountyFactorContract,
  CompiledTestTokenContract,
  bountyFactorLedger,
  bountyFactorPureCircuits as pure,
  bountyFactorZkConfigPath,
  testTokenZkConfigPath,
  Status,
} from '../../contract/index.js';
import { assertSafeBoard, deployImmutable } from '../../contract/deploy.js';
import { bountyWitnesses, createBountyPrivateState, randomScalar, NO_ANSWER } from '../../contract/witnesses.js';

globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;

const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'info', transport: { target: 'pino-pretty' } });
const config = getConfig();
const NETWORK = process.env['MIDNIGHT_NETWORK'] ?? 'local';
const REMOTE = NETWORK !== 'local';
const LONG = 45 * 60_000;
// Three wallets that have never synced take about 47 minutes on Preview.
const SETUP = REMOTE ? 150 * 60_000 : LONG;
const REWARD = 100n;
const STAKE = 10n;
// The deploy-time minimums. Tests use short deadlines, so no minimum window.
const MIN_REWARD = 1n;
const MIN_WINDOW = 0n;
// Short, to keep the run short; a real board needs minutes (the app uses two).
const COMMIT_DELAY = 5n;
// How long a commit gets to be proved and land before its delay must start.
const COMMIT_LANDING = 180n;
const TITLE = 'Factor a 62-bit number';
const DETAILS = 'N is the product of two primes. Send p and q.';
// A minute back, so a block clock running slightly behind can't reject it.
const postedAt = (): bigint => BigInt(Math.floor(Date.now() / 1000) - 60);
const P = 2147483647n;
const Q = 2147483629n;
const N = P * Q;

type Party = { name: string; wallet: MidnightWalletProvider; prov: BountyProviders; psId: string; sk: Uint8Array };

describe(`bounty_factor on ${config.networkId}`, () => {
  let alice: Party; // poster
  let bob: Party; // solver
  let address: ContractAddress;
  let color: TokenColor;
  const posterKey = randomScalar();

  async function call(p: Party, label: string, circuitId: string, args: unknown[], answer: bigint[] = NO_ANSWER) {
    await p.prov.privateStateProvider.forContract(address).set(p.psId, createBountyPrivateState(p.sk, answer));
    const t0 = Date.now();
    const tx = await (submitCallTx as any)(p.prov, {
      compiledContract: CompiledBountyFactorContract,
      contractAddress: address,
      privateStateId: p.psId,
      circuitId,
      args,
    });
    logger.info(`${label}: ok in ${Math.round((Date.now() - t0) / 100) / 10}s (tx ${tx.public.txId.slice(0, 16)}…)`);
    return tx;
  }

  /** The solver's first step: commit to an answer. Resolves once it can be submitted. */
  async function commit(p: Party, id: Uint8Array, answer: bigint[], label: string): Promise<bigint> {
    // Another solver's commit landing first can get this one refused (retry.ts).
    const usableAt = await retryRefused(async () => {
      const at = BigInt(Math.floor(Date.now() / 1000)) + COMMIT_DELAY + COMMIT_LANDING;
      await call(p, `${label} commit (${p.name})`, 'commit', [pure.commitmentFor(id, p.sk, answer), at]);
      return at;
    });
    // Past it by a margin, so the block time is past it too.
    await new Promise((r) => setTimeout(r, Math.max(0, Number(usableAt) * 1000 + 15_000 - Date.now())));
    return usableAt;
  }

  beforeAll(async () => {
    const env: EnvironmentConfiguration = {
      walletNetworkId: config.networkId,
      networkId: config.networkId,
      indexer: config.indexer,
      indexerWS: config.indexerWS,
      node: config.node,
      nodeWS: config.nodeWS,
      faucet: config.faucet,
      proofServer: config.proofServer,
    };
    const make = async (role: 'ALICE' | 'BOB', name: string): Promise<Party> => {
      const setup = resolveWallet(NETWORK, role);
      const wallet = await MidnightWalletProvider.build(logger, env, setup.secret);
      await wallet.start();
      await syncWallet(logger, wallet.wallet, REMOTE ? 60 * 60_000 : 600_000);
      // Synced is not funded: on a remote network, wait for NIGHT and register it for DUST.
      if (REMOTE) await waitForNightThenDust(logger, wallet.wallet, wallet.unshieldedKeystore, env, config.faucet, { label: setup.role });
      const prov = buildProviders(wallet, bountyFactorZkConfigPath, config, `pf-${name}`);
      return { name, wallet, prov, psId: `PF${name}`, sk: new Uint8Array(randomBytes(32)) };
    };
    alice = await make('ALICE', 'alice');
    bob = await make('BOB', 'bob');
    const tokenProv = buildProviders(alice.wallet, testTokenZkConfigPath, config, 'pf-alice-token');

    const token = await (deployContract as any)(tokenProv, { compiledContract: CompiledTestTokenContract });
    const tokenAddress: ContractAddress = token.deployTxData.public.contractAddress;
    color = tokenColor('bounty:test-token', tokenAddress);
    const bounty = await deployImmutable(alice.prov, {
      compiledContract: CompiledBountyFactorContract,
      privateStateId: alice.psId,
      initialPrivateState: createBountyPrivateState(alice.sk),
      args: [color.bytes, MIN_REWARD, MIN_WINDOW, COMMIT_DELAY],
    });
    address = bounty.deployTxData.public.contractAddress;
    await assertSafeBoard(alice.prov, CompiledBountyFactorContract, address, {
      contract: new BountyFactorContract(bountyWitnesses),
      ledger: bountyFactorLedger,
      args: (s) => [s.rewardColor, s.minReward, s.minWindow, s.commitDelay],
    }); // on chain, as deployed, and nobody can change it

    const keys = encryptionKeys(alice.wallet, bob.wallet);
    for (const [to, amount] of [[alice, REWARD], [bob, STAKE]] as const) {
      await (submitCallTx as any)(tokenProv, {
        compiledContract: CompiledTestTokenContract,
        contractAddress: tokenAddress,
        circuitId: 'mint',
        args: [amount, mintNonce(), recipientOf(to.wallet)],
        additionalCoinEncPublicKeyMappings: keys,
      });
      await syncWallet(logger, alice.wallet.wallet, 600_000);
    }
    await waitForShieldedBalance(alice.wallet, color, REWARD, { logger });
    await waitForShieldedBalance(bob.wallet, color, STAKE, { logger });
  }, SETUP);

  afterAll(async () => {
    for (const p of [alice, bob]) if (p) await p.wallet.stop().catch(() => undefined);
  });

  it('pays a solver who knows the factors; the poster decrypts them', async () => {
    const salt = new Uint8Array(randomBytes(32));
    const id = pure.bountyIdFor(salt, alice.sk);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 3600);
    await call(alice, 'post', 'postBounty', [salt, freshCoin(color, REWARD), pure.posterPublicKey(posterKey), N, deadline, TITLE, DETAILS, postedAt()]);

    const answer = [P, Q, 0n, 0n];
    const usableAt = await commit(bob, id, answer, 'factor');
    await syncWallet(logger, bob.wallet.wallet, 600_000);
    const before = await shieldedBalance(bob.wallet, color);
    await call(bob, 'submit (bob)', 'submit', [id, freshCoin(color, STAKE), usableAt], answer);
    const after = await waitForShieldedBalance(bob.wallet, color, before + REWARD, { logger });
    expect(after - before).toEqual(REWARD);

    const s = await alice.prov.publicDataProvider.queryContractState(address);
    const l = bountyFactorLedger(ledgerState(s));
    expect(l.bounties.lookup(id).status).toEqual(Status.SOLVED);
    expect(l.listings.lookup(id)).toMatchObject({ title: TITLE, details: DETAILS, reward: REWARD });
    expect(pure.decrypt(l.deliveries.lookup(id), posterKey, id)).toEqual([P, Q, 0n, 0n]);
  }, LONG);
});
