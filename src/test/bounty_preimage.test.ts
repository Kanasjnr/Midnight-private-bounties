// Devnet tests for the preimage bounty: real proofs, real transactions.
//
//   D1  A solver submits in one transaction and is paid; the poster reads the
//       delivery from the chain and decrypts it; nothing secret reaches public
//       state.
//   D2  A wrong answer is rejected before anything is proved, and changes
//       nothing.
//   D3  Two solvers race: one is paid, and the node rejects the other's
//       transaction whole.
//   D4  Refund: rejected before the deadline; after it, someone else sends the
//       refund and the poster gets the reward back.
//   D5  A submit started before the deadline but landing after it is rejected
//       whole: the bounty stays open and nobody is paid.
//   D7  Posts landing while a submit is on its way get it refused with the usual
//       cost limit, but not when it left room in the limit (contract/room.ts).
//
// The poster derives a separate encryption key for every bounty (keys.ts).

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomBytes } from 'node:crypto';
import { submitCallTx } from '@midnightntwrk/midnight-js-contracts';
import { type ContractAddress, encodeCoinPublicKey } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { STAR, addressOf, nightBalance, nightOwned, settledNight } from './night.js';
import { assertNotInPublicState } from './sim.js';
import type { EnvironmentConfiguration } from '@midnightntwrk/testkit-js';
import pino from 'pino';
import { WebSocket } from 'ws';

import { getConfig } from '../config.js';
import { MidnightWalletProvider, resolveWallet, syncWallet, waitForNightThenDust } from '../wallet.js';
import { buildProviders, ledgerState, type BountyProviders } from '../providers.js';
import {
  BountyPreimageContract,
  CompiledBountyPreimageContract,
  bountyPreimageLedger,
  bountyPreimagePureCircuits as pure,
  bountyPreimageZkConfigPath,
  Status,
  type BountyPreimageLedger,
} from '../../contract/index.js';
import { bountyWitnesses, createBountyPrivateState, randomScalar, NO_ANSWER } from '../../contract/witnesses.js';
import { posterKeyFor } from '../../contract/keys.js';
import { retryRefused } from '../../contract/retry.js';
import { assertSafeBoard, deployImmutable } from '../../contract/deploy.js';
import { withRoom } from '../../contract/room.js';

globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;

const logger = pino({ level: process.env['LOG_LEVEL'] ?? 'info', transport: { target: 'pino-pretty' } });
const config = getConfig();
const NETWORK = process.env['MIDNIGHT_NETWORK'] ?? 'local';
const REMOTE = NETWORK !== 'local';
const LONG = 45 * 60_000;
// Three wallets that have never synced take about 47 minutes on Preview.
const SETUP = REMOTE ? 150 * 60_000 : LONG;
// Small, because the Preview wallets are shared by every run and some rewards stay locked.
const REWARD = STAR / 10n;
// The deploy-time minimums. Tests use short deadlines, so no minimum window.
const MIN_REWARD = 1n;
const MIN_WINDOW = 0n;
// Short, to keep the run short; a real board needs minutes (the app uses ten).
const COMMIT_DELAY = 5n;
// How long a commit gets to be proved and land before its delay must start.
const COMMIT_LANDING = 180n;
const TITLE = 'Name the ship in the bottle';
const DETAILS = 'What was the ship in the bottle on the mantel called? One word, as on its label. ⛵';
// A minute back, so a block clock running slightly behind can't reject it.
const postedAt = (): bigint => BigInt(Math.floor(Date.now() / 1000) - 60);

const nowSec = (): number => Math.floor(Date.now() / 1000);
const newId = (): Uint8Array => new Uint8Array(randomBytes(32));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fieldBytes = (x: bigint): Uint8Array => {
  const b = new Uint8Array(32);
  for (let i = 0; i < 32; i++) b[i] = Number((x >> BigInt(8 * i)) & 0xffn);
  return b;
};
const randomAnswer = (): bigint[] => [randomScalar(), randomScalar(), randomScalar(), randomScalar()];

function errText(e: unknown): string {
  const parts: string[] = [];
  let cur: unknown = e;
  for (let depth = 0; cur && depth < 5; depth++) {
    parts.push(cur instanceof Error ? cur.message : String(cur));
    cur = (cur as { cause?: unknown }).cause;
  }
  return parts.join(' | cause: ').replace(/\s+/g, ' ').slice(0, 1500);
}

type Party = {
  name: string;
  wallet: MidnightWalletProvider;
  prov: BountyProviders; // for the bounty contract
  psId: string;
  sk: Uint8Array;
};

describe(`bounty_preimage on ${config.networkId}`, () => {
  let alice: Party; // poster
  let bob: Party; // solver
  let charlie: Party; // second solver
  let address: ContractAddress;

  const posterSeed = new Uint8Array(randomBytes(32)); // derives the poster's key per bounty
  const D4salt = newId(); // D4's ID comes from this salt and Alice's secret
  let D4: Uint8Array;
  let d4Deadline = 0;

  async function query(): Promise<BountyPreimageLedger> {
    const s = await alice.prov.publicDataProvider.queryContractState(address);
    expect(s).not.toBeNull();
    return bountyPreimageLedger(ledgerState(s));
  }

  async function balance(p: Party): Promise<bigint> {
    await syncWallet(logger, p.wallet.wallet, 600_000);
    return nightBalance(p.wallet);
  }

  async function call(p: Party, label: string, circuitId: string, args: unknown[], answer: bigint[] = NO_ANSWER) {
    await p.prov.privateStateProvider.forContract(address).set(p.psId, createBountyPrivateState(p.sk, answer));
    const t0 = Date.now();
    const tx = await (submitCallTx as any)(p.prov, {
      compiledContract: CompiledBountyPreimageContract,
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

  async function post(salt: Uint8Array, answer: bigint[], deadline: number, label: string) {
    const before = await balance(alice);
    const id = pure.bountyIdFor(salt, alice.sk);
    const key = await posterKeyFor(posterSeed, address, id);
    await call(alice, label, 'postBounty', [salt, REWARD, addressOf(alice.wallet), pure.posterPublicKey(key), pure.answerHash(answer), BigInt(deadline), TITLE, DETAILS, postedAt()]);
    // Exactly the reward left the poster's wallet: fees are paid in DUST.
    expect(await settledNight(alice.wallet, before - REWARD)).toEqual(before - REWARD);
    return { id, key };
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
    const make = async (role: 'ALICE' | 'BOB' | 'CHARLIE', name: string): Promise<Party> => {
      const setup = resolveWallet(NETWORK, role);
      const wallet = await MidnightWalletProvider.build(logger, env, setup.secret);
      await wallet.start();
      await syncWallet(logger, wallet.wallet, REMOTE ? 60 * 60_000 : 600_000);
      // Synced is not funded: on a remote network, wait for NIGHT and register it for DUST.
      if (REMOTE) await waitForNightThenDust(logger, wallet.wallet, wallet.unshieldedKeystore, env, config.faucet, { label: setup.role });
      // One store, and so one LevelDB directory, per party.
      const prov = buildProviders(wallet, bountyPreimageZkConfigPath, config, `pb-${name}`);
      return { name, wallet, prov, psId: `PB${name}`, sk: new Uint8Array(randomBytes(32)) };
    };
    alice = await make('ALICE', 'alice');
    bob = await make('BOB', 'bob');
    charlie = await make('CHARLIE', 'charlie');

    const bounty = await deployImmutable(alice.prov, {
      compiledContract: CompiledBountyPreimageContract,
      privateStateId: alice.psId,
      initialPrivateState: createBountyPrivateState(alice.sk),
      args: [MIN_REWARD, MIN_WINDOW, COMMIT_DELAY],
    });
    address = bounty.deployTxData.public.contractAddress;
    await assertSafeBoard(alice.prov, CompiledBountyPreimageContract, address, {
      contract: new BountyPreimageContract(bountyWitnesses),
      ledger: bountyPreimageLedger,
      args: (s) => [s.minReward, s.minWindow, s.commitDelay],
    }); // on chain, as deployed, and nobody can change it
    logger.info(`bounty contract ${address}`);
  }, SETUP);

  afterAll(async () => {
    for (const p of [alice, bob, charlie]) if (p) await p.wallet.stop().catch(() => undefined);
  });

  it('D4 setup: posts a short-deadline bounty; an early refund is rejected', async () => {
    // Long enough to cover D1 to D3, which run while this deadline passes.
    d4Deadline = nowSec() + 300;
    ({ id: D4 } = await post(D4salt, randomAnswer(), d4Deadline, 'D4 postBounty'));
    await expect(call(alice, 'D4 early refund', 'refund', [D4])).rejects.toThrow(/Deadline has not passed/);
  }, LONG);

  it('D1: a committed answer, then one submit, pays the solver; the poster decrypts; nothing secret is public', async () => {
    const answer = randomAnswer();
    const { id, key } = await post(newId(), answer, nowSec() + 3600, 'D1 postBounty');

    const usableAt = await commit(bob, id, answer, 'D1');
    const bobBefore = await balance(bob);
    await call(bob, 'D1 submit (bob)', 'submit', [id, addressOf(bob.wallet), usableAt], answer);
    const bobAfter = await settledNight(bob.wallet, bobBefore + REWARD);
    expect(bobAfter - bobBefore).toEqual(REWARD);

    const l = await query();
    expect(l.bounties.lookup(id).status).toEqual(Status.SOLVED);
    // The text came through a real transaction, unicode included.
    expect(l.listings.lookup(id)).toMatchObject({ title: TITLE, details: DETAILS });
    const delivery = l.deliveries.lookup(id);
    expect(pure.decrypt(delivery, key, id)).toEqual(answer);

    const secrets: Record<string, Uint8Array> = {
      posterSk: alice.sk,
      solverSk: bob.sk,
      posterKey: fieldBytes(key),
      posterSeed,
      solverCoinKey: encodeCoinPublicKey(bob.wallet.getCoinPublicKey()),
      posterCoinKey: encodeCoinPublicKey(alice.wallet.getCoinPublicKey()),
    };
    answer.forEach((m, i) => (secrets[`answer[${i}]`] = fieldBytes(m)));
    assertNotInPublicState(l, secrets);
  }, LONG);

  it('D2: a wrong answer is rejected before proving and changes nothing', async () => {
    const answer = randomAnswer();
    const { id } = await post(newId(), answer, nowSec() + 3600, 'D2 postBounty');
    const wrong = [...answer];
    wrong[3] += 1n;
    await expect(call(bob, 'D2 wrong answer', 'submit', [id, addressOf(bob.wallet), 0n], wrong)).rejects.toThrow(/Wrong answer/);
    const l = await query();
    expect(l.bounties.lookup(id).status).toEqual(Status.OPEN);
    expect(l.deliveries.member(id)).toBe(false);
  }, LONG);

  it('D3: two solvers race; only one is paid', async () => {
    const answer = randomAnswer();
    const { id } = await post(newId(), answer, nowSec() + 3600, 'D3 postBounty');
    const [bobAt, charlieAt] = await Promise.all([commit(bob, id, answer, 'D3'), commit(charlie, id, answer, 'D3')]);
    const bobBefore = await balance(bob);
    const charlieBefore = await balance(charlie);

    const settled = await Promise.allSettled([
      call(bob, 'D3 submit (bob, race)', 'submit', [id, addressOf(bob.wallet), bobAt], answer),
      call(charlie, 'D3 submit (charlie, race)', 'submit', [id, addressOf(charlie.wallet), charlieAt], answer),
    ]);
    const winners = settled.flatMap((s, i) => (s.status === 'fulfilled' ? [i === 0 ? 'bob' : 'charlie'] : []));
    settled.forEach((s, i) => s.status === 'rejected' && logger.info(`D3 loser ${i === 0 ? 'bob' : 'charlie'}: ${errText(s.reason).slice(0, 300)}`));
    expect(winners).toHaveLength(1);

    // The winner's NIGHT can take a moment to show; the loser's mustn't change.
    const bobDelta = (winners[0] === 'bob' ? await settledNight(bob.wallet, bobBefore + REWARD) : await balance(bob)) - bobBefore;
    const charlieDelta = (winners[0] === 'charlie' ? await settledNight(charlie.wallet, charlieBefore + REWARD) : await balance(charlie)) - charlieBefore;
    logger.info(`D3 winner ${winners[0]}: bob ${bobDelta}, charlie ${charlieDelta}`);
    expect(winners[0] === 'bob' ? [bobDelta, charlieDelta] : [charlieDelta, bobDelta]).toEqual([REWARD, 0n]);
    expect((await query()).bounties.lookup(id).status).toEqual(Status.SOLVED);
  }, LONG);

  it('D4: after the deadline a stranger can send the refund, and it goes to the poster', async () => {
    const wait = (d4Deadline + 10 - nowSec()) * 1000;
    if (wait > 0) await sleep(wait);
    const [aliceBefore, bobBefore] = [await balance(alice), await balance(bob)];
    await call(bob, 'D4 refund (sent by bob)', 'refund', [D4]);
    const aliceAfter = await settledNight(alice.wallet, aliceBefore + REWARD);
    expect(aliceAfter - aliceBefore).toEqual(REWARD);
    expect(await balance(bob)).toEqual(bobBefore);
    expect((await query()).bounties.lookup(D4).status).toEqual(Status.REFUNDED);
  }, LONG);

  /** `p`, holding each proved and balanced transaction back until `at` (seconds) has passed. */
  function heldUntil(p: Party, at: number): Party {
    const { midnightProvider } = p.prov;
    const submitTx: typeof midnightProvider.submitTx = async (tx) => {
      await new Promise((r) => setTimeout(r, Math.max(0, at * 1000 - Date.now())));
      return midnightProvider.submitTx(tx);
    };
    return { ...p, prov: { ...p.prov, midnightProvider: { ...midnightProvider, submitTx } } };
  }

  it('D5: a submit landing after the deadline is rejected whole, and pays nobody', async () => {
    const answer = randomAnswer();
    // The commitment comes first, or the deadline would pass while it ages.
    const salt = newId();
    const usableAt = await commit(bob, pure.bountyIdFor(salt, alice.sk), answer, 'D5');
    // Room to post and to prove on a slow machine; the submission is then held
    // until the deadline has passed.
    const deadline = nowSec() + 300;
    const { id } = await post(salt, answer, deadline, 'D5 postBounty');
    const bobBefore = await balance(bob);
    await expect(call(heldUntil(bob, deadline + 20), 'D5 late submit', 'submit', [id, addressOf(bob.wallet), usableAt], answer)).rejects.toThrow(
      /rejected the transaction|recorded on chain with status 'Fail/,
    );
    await syncWallet(logger, bob.wallet.wallet, 600_000);
    expect(await settledNight(bob.wallet, bobBefore)).toEqual(bobBefore);
    const l = await query();
    expect(l.bounties.lookup(id).status).toEqual(Status.OPEN);
    expect(l.deliveries.member(id)).toBe(false);
  }, LONG);

  it("D6: a post that fails on chain doesn't cost the poster the reward", async () => {
    const salt = newId();
    const id = pure.bountyIdFor(salt, alice.sk);
    const key = await posterKeyFor(posterSeed, address, id);
    await balance(alice);
    const before = await nightOwned(alice.wallet);
    const held = async () => (await alice.prov.publicDataProvider.queryUnshieldedBalances(address))?.reduce((sum, b) => sum + b.balance, 0n) ?? 0n;
    const heldBefore = await held();
    const deadline = nowSec() + 60;
    await expect(
      call(heldUntil(alice, deadline + 20), 'D6 late post', 'postBounty', [salt, REWARD, addressOf(alice.wallet), pure.posterPublicKey(key), pure.answerHash(randomAnswer()), BigInt(deadline), TITLE, DETAILS, postedAt()]),
    ).rejects.toThrow(/rejected the transaction|recorded on chain with status 'Fail/);
    await syncWallet(logger, alice.wallet.wallet, 600_000);
    // The wallet can go on holding the coin back for a while, so this counts what
    // it owns, not what it's ready to spend.
    expect(await nightOwned(alice.wallet)).toEqual(before);
    logger.info(`D6: ready to spend ${await nightBalance(alice.wallet)} of ${before}`);
    expect(await held()).toEqual(heldBefore);
    expect((await query()).bounties.member(id)).toBe(false);
  }, LONG);

  it("D7: a poster's posts stop a submit with the usual limit, but not one with room in it", async () => {
    // A small board of its own: there, a couple of posts are enough.
    const main = address;
    const board = await deployImmutable(alice.prov, {
      compiledContract: CompiledBountyPreimageContract,
      privateStateId: alice.psId,
      initialPrivateState: createBountyPrivateState(alice.sk),
      args: [MIN_REWARD, MIN_WINDOW, COMMIT_DELAY],
    });
    address = board.deployTxData.public.contractAddress;
    try {
      const answer = randomAnswer();
      const { id } = await post(newId(), answer, nowSec() + 7200, 'D7 postBounty');
      const usableAt = await commit(bob, id, answer, 'D7');
      const to = addressOf(bob.wallet);
      /** Runs `submit` with its proved transaction held back while Alice posts twice. */
      const overtaken = async (submit: (p: Party) => Promise<any>) => {
        let proved!: () => void;
        let letGo!: () => void;
        const ready = new Promise<void>((r) => (proved = r));
        const go = new Promise<void>((r) => (letGo = r));
        const { midnightProvider } = bob.prov;
        const submitTx: typeof midnightProvider.submitTx = async (tx) => {
          proved();
          await go;
          return midnightProvider.submitTx(tx);
        };
        const out = submit({ ...bob, prov: { ...bob.prov, midnightProvider: { ...midnightProvider, submitTx } } }).catch((e: unknown) => e);
        await Promise.race([ready, out]);
        for (let i = 0; i < 2; i++) await post(newId(), randomAnswer(), nowSec() + 3600, `D7 filler ${i + 1}`);
        letGo();
        return out;
      };

      const usual = await overtaken((p) => call(p, 'D7 usual submit', 'submit', [id, to, usableAt], answer));
      expect(errText(usual)).toMatch(/rejected the transaction/);
      expect((await query()).bounties.lookup(id).status).toEqual(Status.OPEN);

      const before = await balance(bob);
      const landed = await overtaken((p) => {
        const target = { compiledContract: CompiledBountyPreimageContract, contractAddress: address, privateStateId: p.psId };
        const contract = withRoom({ callTx: {} as Record<string, (...args: unknown[]) => Promise<any>> }, p.prov, target, ['submit']);
        return contract.callTx['submit']!(id, to, usableAt);
      });
      expect(errText(landed)).not.toMatch(/rejected|recorded on chain/);
      expect(landed.public.status).toEqual('SucceedEntirely');
      logger.info(`D7: landed with room, fees ${JSON.stringify(landed.public.fees, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v))}`);
      expect((await query()).bounties.lookup(id).status).toEqual(Status.SOLVED);
      expect(await settledNight(bob.wallet, before + REWARD)).toEqual(before + REWARD);
    } finally {
      address = main;
    }
  }, LONG);
});
