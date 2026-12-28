// Spike Q17 on a real network: proofs, transactions and NIGHT balances.
//
//   N1  Verified answer: posting takes the reward out of the poster's wallet,
//       and a correct answer pays it into the solver's.
//   N2  Reviewed work: nothing moves on accept; the contributor then claims.
//   N3  Refund: refused early; after the deadline a stranger sends it, and the
//       NIGHT lands in the poster's wallet, not theirs.
//   N4  Two refunds of one bounty at once: only one pays, while the contract
//       still holds another bounty's NIGHT.
//   N5  A reward bigger than the wallet's balance is refused by the wallet.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { firstValueFrom } from 'rxjs';
import pino from 'pino';
import { WebSocket } from 'ws';
import type { EnvironmentConfiguration } from '@midnightntwrk/testkit-js';
import { submitCallTx } from '@midnightntwrk/midnight-js-contracts';
import { CompiledContract } from '@midnightntwrk/midnight-js-protocol/v9/compact-js';
import { encodeUserAddress } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { getConfig } from '../../../../src/config.js';
import { buildProviders, ledgerState, type BountyProviders } from '../../../../src/providers.js';
import { startWallet, syncWallet, type MidnightWalletProvider } from '../../../../src/wallet.js';
import { deployImmutable } from '../../../../contract/deploy.js';
import { Contract, Status, ledger, pureCircuits } from '../contract/managed/night_bounty/contract/index.js';

(globalThis as { WebSocket?: unknown }).WebSocket = WebSocket;
const NETWORK = process.env['MIDNIGHT_NETWORK'] ?? 'local';
const base = getConfig();
// compose.yml here uses its own ports.
const config = NETWORK !== 'local' ? base : {
  ...base,
  indexer: 'http://127.0.0.1:18088/api/v4/graphql', indexerWS: 'ws://127.0.0.1:18088/api/v4/graphql/ws',
  node: 'http://127.0.0.1:19944', nodeWS: 'ws://127.0.0.1:19944',
};
const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'info', transport: { target: 'pino-pretty', options: { colorize: false } } });
const LONG = 10 * 60_000;
const NIGHT = '0'.repeat(64);
const STAR = 1_000_000n; // 1 NIGHT
const REVIEWED = new Uint8Array(32);
const zk = new URL('../contract/managed/night_bounty', import.meta.url).pathname;

type PS = { sk: Uint8Array; answer: Uint8Array };
const witnesses = {
  secret: ({ privateState }: { privateState: PS }): [PS, Uint8Array] => [privateState, privateState.sk],
  answer: ({ privateState }: { privateState: PS }): [PS, Uint8Array] => [privateState, privateState.answer],
};
const Compiled = (CompiledContract.make('NightBounty', Contract as never) as any).pipe(
  CompiledContract.withWitnesses(witnesses as never),
  CompiledContract.withCompiledFileAssets(zk),
);

const rand = () => new Uint8Array(randomBytes(32));
const nowSec = () => Math.floor(Date.now() / 1000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function errText(e: unknown): string {
  const parts: string[] = [];
  for (let c = e, i = 0; c && i < 6; c = (c as { cause?: unknown }).cause, i++) parts.push(c instanceof Error ? c.message : String(c));
  return parts.join(' | cause: ').replace(/\s+/g, ' ');
}

type Party = { name: string; wallet: MidnightWalletProvider; prov: BountyProviders; ps: PS; to: { bytes: Uint8Array } };

describe(`bounties paid in NIGHT, on ${config.networkId}`, () => {
  let alice: Party; // poster
  let bob: Party; // solver and contributor
  let address: string;

  async function call(p: Party, circuitId: string, args: unknown[]) {
    await p.prov.privateStateProvider.forContract(address as never).set(p.name, p.ps);
    const t0 = Date.now();
    const tx = await (submitCallTx as any)(p.prov, { compiledContract: Compiled, contractAddress: address, privateStateId: p.name, circuitId, args });
    logger.info(`Q17 ${circuitId} (${p.name}): ${(Date.now() - t0) / 1000}s, tx ${tx.public.txId}, block ${tx.public.blockHeight}`);
    return tx;
  }
  const night = async (p: Party): Promise<bigint> => {
    const s = await firstValueFrom(p.wallet.wallet.state());
    return BigInt((s.unshielded.balances as Record<string, bigint>)[NIGHT] ?? 0n);
  };
  /** The wallet's NIGHT once it reaches `want`, or the last value seen after a minute. */
  const settled = async (p: Party, want: bigint) => {
    let last = await night(p);
    for (const t0 = Date.now(); last !== want && Date.now() - t0 < 60_000; last = await night(p)) await sleep(1_000);
    return last;
  };
  const bounty = async (id: Uint8Array) => ledger(ledgerState(await alice.prov.publicDataProvider.queryContractState(address as never))).bounties.lookup(id);
  const held = async () => {
    const b = await alice.prov.publicDataProvider.queryUnshieldedBalances(address as never);
    return JSON.stringify(b, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));
  };
  const post = async (amount: bigint, target: Uint8Array, secs = 3600) => {
    const [id, before] = [rand(), await night(alice)];
    const deadline = nowSec() + secs;
    await call(alice, 'post', [id, amount, alice.to, BigInt(deadline), target]);
    expect(await settled(alice, before - amount)).toBe(before - amount); // fees are in DUST
    return { id, deadline };
  };

  beforeAll(async () => {
    const env = { walletNetworkId: config.networkId, ...config } as EnvironmentConfiguration;
    const make = async (role: string): Promise<Party> => {
      const wallet = await startWallet(logger, env, { network: NETWORK, role, faucet: config.faucet, syncTimeoutMs: LONG });
      const name = role.toLowerCase();
      return { name, wallet, prov: buildProviders(wallet, zk, config, `q17-${name}`), ps: { sk: rand(), answer: rand() }, to: { bytes: encodeUserAddress(wallet.unshieldedKeystore.getAddress()) } };
    };
    [alice, bob] = [await make('ALICE'), await make('BOB')];
    const d = await deployImmutable(alice.prov as never, { compiledContract: Compiled, privateStateId: alice.name, initialPrivateState: alice.ps, args: [] } as never);
    address = (d as any).deployTxData.public.contractAddress;
    logger.info(`Q17 contract ${address}; alice ${await night(alice)}, bob ${await night(bob)}`);
  }, LONG * 2);
  afterAll(async () => {
    for (const p of [alice, bob]) if (p) await p.wallet.stop().catch(() => undefined);
  });

  it('N1: a correct answer is paid straight to the solver', async () => {
    const { id } = await post(100n * STAR, pureCircuits.answerHash(bob.ps.answer));
    logger.info(`Q17 contract holds ${await held()}`);
    const before = await night(bob);
    const tx = await call(bob, 'solve', [id, bob.to]);
    expect(await settled(bob, before + 100n * STAR)).toBe(before + 100n * STAR);
    expect((await bounty(id)).status).toBe(Status.PAID);
    logger.info(`Q17 public outputs of solve: ${JSON.stringify(tx.public.unshielded, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v))}`);
  }, LONG);

  it('N2: reviewed work is claimed after the poster accepts it', async () => {
    const { id } = await post(250n * STAR, REVIEWED);
    await expect(call(bob, 'claim', [id, bob.to])).rejects.toThrow(/Not accepted yet/);
    const before = await night(bob);
    await call(alice, 'approve', [id, pureCircuits.idOf(id, bob.ps.sk)]);
    expect(await night(bob)).toBe(before);
    await call(bob, 'claim', [id, bob.to]);
    expect(await settled(bob, before + 250n * STAR)).toBe(before + 250n * STAR);
  }, LONG);

  /** Waits until a refund is allowed, with a margin for the block clock. */
  const expire = (deadline: number) => sleep(Math.max(0, (deadline + 12 - nowSec()) * 1000));

  it("N3: a stranger's refund goes to the poster", async () => {
    const { id, deadline } = await post(40n * STAR, REVIEWED, 75);
    await expect(call(bob, 'refund', [id])).rejects.toThrow(/Deadline has not passed/);
    await expire(deadline);
    const [a, b] = [await night(alice), await night(bob)];
    await call(bob, 'refund', [id]);
    expect(await settled(alice, a + 40n * STAR)).toBe(a + 40n * STAR);
    expect(await night(bob)).toBe(b);
    expect((await bounty(id)).status).toBe(Status.REFUNDED);
  }, LONG);

  it('N4: two refunds at once pay once, and leave another bounty alone', async () => {
    const other = await post(40n * STAR, REVIEWED); // stays open: its NIGHT must not be touched
    const { id, deadline } = await post(40n * STAR, REVIEWED, 75);
    await expire(deadline);
    const [a, b] = [await night(alice), await night(bob)];
    const both = await Promise.allSettled([call(bob, 'refund', [id]), call(alice, 'refund', [id])]);
    both.forEach((r) => r.status === 'rejected' && logger.info(`Q17 losing refund: ${errText(r.reason).slice(0, 700)}`));
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await settled(alice, a + 40n * STAR)).toBe(a + 40n * STAR);
    expect(await night(bob)).toBe(b);
    expect((await bounty(id)).status).toBe(Status.REFUNDED);
    expect((await bounty(other.id)).status).toBe(Status.OPEN);
    logger.info(`Q17 contract holds ${await held()}`);
    expect(await held()).toContain(`${40n * STAR}`);
  }, LONG);

  it("N5: a reward the wallet can't cover is refused before anything is sent", async () => {
    await syncWallet(logger, bob.wallet.wallet, LONG);
    const before = await night(bob);
    const err = await call(bob, 'post', [rand(), before + STAR, bob.to, BigInt(nowSec() + 3600), REVIEWED]).then(() => null, (e: unknown) => e);
    logger.info(`Q17 too little NIGHT: ${errText(err).slice(0, 700)}`);
    expect(errText(err)).toMatch(/insufficient funds/i);
    expect(await night(bob)).toBe(before);
  }, LONG);
});
