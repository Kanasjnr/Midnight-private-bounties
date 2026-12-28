// In-memory tests for the preimage bounty: every circuit and every guard, run
// in compact-runtime with no network and no proofs. Fast enough for every edit.

import { describe, expect, it } from 'vitest';
import { Sim, assertNotInPublicState, expectRejects, walletOf } from './sim.js';
import {
  Contract,
  ledger,
  pureCircuits,
  Status,
  type Delivery,
} from '../../contract/managed/bounty_preimage/contract/index.js';
import { bountyWitnesses, createBountyPrivateState, randomScalar } from '../../contract/witnesses.js';
import { posterKeyFor } from '../../contract/keys.js';

const REWARD = 100n;
// The deploy-time minimums. Most tests use short deadlines, so no minimum window.
const MIN_REWARD = 1n;
const MIN_WINDOW = 0n;
const COMMIT_DELAY = 60n;
const TITLE = 'Name the ship in the bottle';
const DETAILS = 'What was the ship in the bottle on the mantel called? One word, as on its label. ⛵';
const POSTER_PK = 'b0'.repeat(32); // coin public keys, hex, and the wallets' NIGHT addresses too
const SOLVER_PK = 'a0'.repeat(32);
const OTHER_PK = 'c0'.repeat(32);

const rand32 = (): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(32));
const hex = (u: Uint8Array): string => Buffer.from(u).toString('hex');
const nowSec = (): bigint => BigInt(Math.floor(Date.now() / 1000));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A field element as the 32 little-endian bytes it would occupy in state. */
const fieldBytes = (x: bigint): Uint8Array => {
  const b = new Uint8Array(32);
  for (let i = 0; i < 32; i++) b[i] = Number((x >> BigInt(8 * i)) & 0xffn);
  return b;
};

const POSTER = walletOf(POSTER_PK);
const SOLVER = walletOf(SOLVER_PK);

type Fixture = Awaited<ReturnType<typeof setup>>;

async function setup(minReward = MIN_REWARD, minWindow = MIN_WINDOW) {
  const posterSk = rand32();
  const solverSk = rand32();
  const posterKey = randomScalar(); // b: the poster's encryption secret, off-chain only
  const answer = [randomScalar(), randomScalar(), randomScalar(), randomScalar()];
  const target = pureCircuits.answerHash(answer);
  const sim = await Sim.deploy({
    contract: new Contract(bountyWitnesses),
    ledger,
    privateState: createBountyPrivateState(posterSk),
    args: [minReward, minWindow, COMMIT_DELAY],
    coinPublicKey: POSTER_PK,
  });

  const asPoster = () => {
    sim.as(POSTER_PK).privateState = createBountyPrivateState(posterSk);
    return sim;
  };
  const asSolver = (ans: bigint[] = answer, pk = SOLVER_PK, sk = solverSk) => {
    sim.as(pk).privateState = createBountyPrivateState(sk, ans);
    return sim;
  };
  // The ID comes from a fresh salt and the poster's secret (second audit, L3).
  const idFor = (salt: Uint8Array) => pureCircuits.bountyIdFor(salt, posterSk);
  const post = async (deadline: bigint = nowSec() + 3600n) => {
    const salt = rand32();
    await asPoster().call('postBounty', salt, REWARD, POSTER, pureCircuits.posterPublicKey(posterKey), target, deadline, TITLE, DETAILS, nowSec());
    return { id: idFor(salt), salt };
  };
  /** The solver's first step, at block time `at`. Returns when the commitment is usable. */
  const commit = async (id: Uint8Array, ans = answer, sk = solverSk, at = nowSec(), usableAt = at + COMMIT_DELAY) => {
    sim.time = at;
    try {
      await sim.call('commit', pureCircuits.commitmentFor(id, sk, ans), usableAt);
    } finally {
      sim.time = undefined;
    }
    return usableAt;
  };
  /** Both steps: commit now, then submit as soon as the commitment is usable. */
  const solve = async (id: Uint8Array, ans = answer, pk = SOLVER_PK, sk = solverSk) => {
    const usableAt = await commit(id, ans, sk);
    sim.time = usableAt;
    try {
      return await asSolver(ans, pk, sk).call('submit', id, walletOf(pk), usableAt);
    } finally {
      sim.time = undefined;
    }
  };
  /** The last call's payments of exactly `value` to `pk`. */
  const paid = (pk: string, value: bigint) => sim.night().paid.filter((p) => p.to === pk && p.amount === value);

  return { sim, posterSk, solverSk, posterKey, answer, target, asPoster, asSolver, idFor, post, paid, commit, solve };
}

describe('bounty_preimage (in memory)', () => {
  it('deploys empty', async () => {
    const { sim } = await setup();
    expect(sim.ledger().bounties.isEmpty()).toBe(true);
  });

  describe('postBounty', () => {
    it('takes the reward in NIGHT and records an open bounty under a pseudonym', async () => {
      const f = await setup();
      const { id } = await f.post();
      expect(f.sim.night()).toEqual({ taken: REWARD, paid: [] });
      const l = f.sim.ledger();
      const b = l.bounties.lookup(id);
      expect(b.status).toEqual(Status.OPEN);
      expect(b.target).toEqual(f.target);
      expect(b.reward).toEqual(REWARD);
      expect(hex(b.refundTo.bytes)).toEqual(POSTER_PK);
      // The poster is a pseudonym, not their secret.
      expect(hex(b.poster)).not.toEqual(hex(f.posterSk));
    });

    it('stores the title and details once, and keeps showing the reward', async () => {
      const f = await setup();
      const { id } = await f.post();
      const posted = { title: TITLE, details: DETAILS };
      expect(f.sim.ledger().listings.lookup(id)).toMatchObject(posted);
      // Solving rewrites the bounty record, not the listing.
      await f.solve(id);
      expect(f.sim.ledger().bounties.lookup(id).reward).toEqual(REWARD);
      expect(f.sim.ledger().listings.lookup(id)).toMatchObject(posted);
    });

    it('takes a post time from 15 minutes before the block time up to the block time', async () => {
      const f = await setup();
      const pk = pureCircuits.posterPublicKey(f.posterKey);
      const soon = nowSec() + 3600n;
      const post = (postedAt: bigint, salt = rand32()) =>
        f.asPoster().call('postBounty', salt, REWARD, POSTER, pk, f.target, soon, TITLE, DETAILS, postedAt);
      await expectRejects(() => post(nowSec() + 60n), 'Post time is in the future');
      // Exactly 15 minutes old is already too old (second audit, S4).
      await expectRejects(() => post(nowSec() - 900n), 'Post time is too old');
      const salt = rand32();
      const postedAt = nowSec() - 895n;
      await post(postedAt, salt);
      expect(f.sim.ledger().listings.lookup(f.idFor(salt)).postedAt).toEqual(postedAt);
    });

    it("takes long text up to the ledger's 32 KiB cell bound, and no more", async () => {
      const f = await setup();
      const pk = pureCircuits.posterPublicKey(f.posterKey);
      const post = (details: string, salt = rand32()) =>
        f.asPoster().call('postBounty', salt, REWARD, POSTER, pk, f.target, nowSec() + 3600n, '', details, nowSec());
      const salt = rand32();
      const long = 'ζ'.repeat(2000);
      await post(long, salt);
      expect(f.sim.ledger().listings.lookup(f.idFor(salt))).toMatchObject({ title: '', details: long });
      // The contract can't check an Opaque string's length; the ledger caps a
      // cell at 32,768 bytes (second audit, L1 and S4).
      await post('A'.repeat(32_700));
      await expectRejects(() => post('A'.repeat(32_800)), 'Cell exceeded maximum bound of 32768');
    });

    it('enforces the deploy-time minimum reward and minimum open window (second audit, L1)', async () => {
      const f = await setup(50n, 3600n);
      const pk = pureCircuits.posterPublicKey(f.posterKey);
      const now = nowSec();
      const post = (reward: bigint, deadline: bigint) =>
        f.asPoster().call('postBounty', rand32(), reward, POSTER, pk, f.target, deadline, TITLE, DETAILS, now);
      await expectRejects(() => post(49n, now + 7200n), 'Reward is below the minimum');
      await expectRejects(() => post(50n, now + 3599n), 'Deadline is too soon');
      await post(50n, now + 3600n);
      expect(f.sim.ledger().minReward).toEqual(50n);
      expect(f.sim.ledger().minWindow).toEqual(3600n);
    });

    it("can't be front-run with the poster's bounty ID (second audit, L3)", async () => {
      const f = await setup();
      const pk = pureCircuits.posterPublicKey(f.posterKey);
      const soon = nowSec() + 3600n;
      const salt = rand32();
      const victimId = f.idFor(salt);
      // A squatter who copies the pending post, salt included, gets a bounty
      // under their own secret, which is a different ID.
      f.sim.as(OTHER_PK).privateState = createBountyPrivateState(rand32());
      await f.sim.call('postBounty', salt, REWARD, POSTER, pk, f.target, soon, TITLE, DETAILS, nowSec());
      expect(f.sim.ledger().bounties.member(victimId)).toBe(false);
      // So the poster's own post still lands, under the ID they expected.
      await f.asPoster().call('postBounty', salt, REWARD, POSTER, pk, f.target, soon, TITLE, DETAILS, nowSec());
      expect(f.sim.ledger().bounties.member(victimId)).toBe(true);
      expect(f.sim.ledger().bounties.size()).toEqual(2n);
    });

    it('rejects a deadline over two years away, such as one in milliseconds (third audit, L2)', async () => {
      const f = await setup();
      await expectRejects(() => f.post(BigInt(Date.now()) + 3_600_000n), 'Deadline is too far away');
      await f.post(nowSec() + 63_000_000n);
    });

    it('rejects a duplicate id, an empty reward and a past deadline', async () => {
      const f = await setup();
      const { salt } = await f.post();
      const pk = pureCircuits.posterPublicKey(f.posterKey);
      const soon = nowSec() + 3600n;
      await expectRejects(() => f.asPoster().call('postBounty', salt, REWARD, POSTER, pk, f.target, soon, TITLE, DETAILS, nowSec()), 'Bounty already exists');
      await expectRejects(() => f.asPoster().call('postBounty', rand32(), 0n, POSTER, pk, f.target, soon, TITLE, DETAILS, nowSec()), 'Reward is below the minimum');
      const free = await setup(0n);
      await expectRejects(() => free.asPoster().call('postBounty', rand32(), 0n, POSTER, pk, free.target, soon, TITLE, DETAILS, nowSec()), 'Reward has no value');
      await expectRejects(() => f.asPoster().call('postBounty', rand32(), REWARD, POSTER, pk, f.target, nowSec() - 1n, TITLE, DETAILS, nowSec()), 'Deadline has passed');
    });
  });

  describe('poster keys (audit H2, L1)', () => {
    it("can't link a poster's bounties through the pseudonym or the encryption key", async () => {
      const f = await setup();
      const seed = rand32();
      const salts = [rand32(), rand32()];
      const ids = salts.map(f.idFor);
      for (const [i, id] of ids.entries()) {
        const b = await posterKeyFor(seed, f.sim.address, id);
        await f.asPoster().call('postBounty', salts[i], REWARD, POSTER, pureCircuits.posterPublicKey(b), f.target, nowSec() + 3600n, TITLE, DETAILS, nowSec());
      }
      const [b1, b2] = ids.map((id) => f.sim.ledger().bounties.lookup(id));
      expect(hex(b1.poster)).not.toEqual(hex(b2.poster));
      expect(b1.posterPk.x).not.toEqual(b2.posterPk.x);

      // The poster still decrypts each delivery with that bounty's own key.
      await f.solve(ids[1]);
      const key = await posterKeyFor(seed, f.sim.address, ids[1]);
      expect(pureCircuits.decrypt(f.sim.ledger().deliveries.lookup(ids[1]), key, ids[1])).toEqual(f.answer);
    });

    it('rejects a poster key nobody should encrypt to', async () => {
      const f = await setup();
      const soon = nowSec() + 3600n;
      // The identity point would make every shared key public.
      await expectRejects(() => f.asPoster().call('postBounty', rand32(), REWARD, POSTER, { x: 0n, y: 1n }, f.target, soon, TITLE, DETAILS, nowSec()), 'Invalid public key');
      // A point that is not on the curve can't be used at all.
      await expectRejects(() => f.asPoster().call('postBounty', rand32(), REWARD, POSTER, { x: 1n, y: 2n }, f.target, soon, TITLE, DETAILS, nowSec()));
      expect(f.sim.ledger().bounties.size()).toEqual(0n);
    });
  });

  describe('submit', () => {
    it('pays the solver, stores the answer encrypted to the poster, and closes the bounty', async () => {
      const f = await setup();
      const { id } = await f.post();
      await f.solve(id);
      const l = f.sim.ledger();

      expect(l.bounties.lookup(id).status).toEqual(Status.SOLVED);
      // The reward, all of it, to the solver's wallet and nowhere else.
      expect(f.sim.night()).toEqual({ taken: 0n, paid: [{ to: SOLVER_PK, amount: REWARD }] });

      const d: Delivery = l.deliveries.lookup(id);
      expect(d.c).not.toEqual(f.answer);
      expect(pureCircuits.decrypt(d, f.posterKey, id)).toEqual(f.answer);
      expect(pureCircuits.decrypt(d, f.posterKey + 1n, id)).not.toEqual(f.answer);
    });

    it('uses a fresh key exchange every time', async () => {
      const a = await setup();
      const { id: id1 } = await a.post();
      await a.solve(id1);
      const { id: id2 } = await a.post();
      await a.solve(id2);
      const d1 = a.sim.ledger().deliveries.lookup(id1);
      const d2 = a.sim.ledger().deliveries.lookup(id2);
      expect(d1.ephemeralPk.x).not.toEqual(d2.ephemeralPk.x);
      expect(d1.c).not.toEqual(d2.c);
    });

    it('rejects a wrong answer, an unknown bounty and a closed bounty', async () => {
      const f = await setup();
      const { id } = await f.post();
      const wrong = [...f.answer];
      wrong[0] += 1n;
      await expectRejects(() => f.solve(id, wrong), 'Wrong answer');
      await expectRejects(() => f.solve(rand32()), 'No such bounty');
      // A rejected call changes nothing.
      expect(f.sim.ledger().bounties.lookup(id).status).toEqual(Status.OPEN);
      expect(f.sim.ledger().deliveries.member(id)).toBe(false);

      await f.solve(id);
      await expectRejects(() => f.solve(id, f.answer, OTHER_PK, rand32()), 'Bounty is closed');
    });

    it('rejects a submission after the deadline', async () => {
      const f = await setup();
      const { id } = await f.post(nowSec() + 30n); // before the commitment is usable
      await expectRejects(() => f.solve(id), 'Deadline has passed');
    });
  });

  describe('commit, then submit (third audit, H1)', () => {
    it('stops a poster who reads a pending answer from claiming the reward first', async () => {
      const f = await setup();
      const { id } = await f.post();
      const usableAt = await f.commit(id);
      // The solver's submit is pending. The poster has decrypted it and tries
      // the same answer, first without a commitment, then with a fresh one.
      f.sim.time = usableAt;
      const asPosterWithAnswer = () => f.asSolver(f.answer, POSTER_PK, f.posterSk);
      await expectRejects(() => asPosterWithAnswer().call('submit', id, POSTER, usableAt), 'Commit to this answer first');
      const late = await f.commit(id, f.answer, f.posterSk, usableAt);
      f.sim.time = usableAt + COMMIT_DELAY - 1n;
      await expectRejects(() => asPosterWithAnswer().call('submit', id, POSTER, late), 'The commitment is too recent');
      await f.asSolver().call('submit', id, SOLVER, usableAt);
      expect(f.paid(SOLVER_PK, REWARD)).toHaveLength(1);
    });

    it("two solvers' commits don't get in each other's way (the Preview race, 2026-12-27)", async () => {
      const f = await setup();
      const { id } = await f.post();
      const otherSk = rand32();
      const now = nowSec();
      // Both are proved against the same state, with the same time as in that race.
      const before = f.sim.snapshot();
      await f.commit(id, f.answer, otherSk, now);
      const pending = f.sim.lastTranscript();
      f.sim.restore(before);
      await f.commit(id, f.answer, f.solverSk, now);
      f.sim.replay(pending);
      expect(f.sim.ledger().commitments.size()).toEqual(2n);
    });

    it("on a new board, one commit landing puts another over its cost limit until it's priced again (retry.ts)", async () => {
      const f = await setup();
      const { id } = await f.post();
      const now = nowSec();
      // One commit is there already, as in that race. It's one of the sizes where the next costs more.
      await f.commit(id, f.answer, rand32(), now);
      const before = f.sim.snapshot();
      await f.commit(id, f.answer, rand32(), now);
      const pending = f.sim.lastTranscript();
      f.sim.restore(before);
      const check = f.sim.priced(pending);
      check(before);
      await f.commit(id, f.answer, f.solverSk, now);
      expect(() => check(f.sim.snapshot())).toThrow(/ran out of gas budget/);
      f.sim.priced(pending)(f.sim.snapshot());
    });

    it('a poster can stop a pending submit by growing the board, but it lands when sent again, before their copy is usable (fourth audit, H1)', async () => {
      const f = await setup();
      const { id } = await f.post();
      const usableAt = await f.commit(id);
      const ready = f.sim.snapshot();
      f.sim.time = usableAt;
      await f.asSolver().call('submit', id, SOLVER, usableAt);
      const pending = f.sim.lastTranscript();
      f.sim.restore(ready);
      const check = f.sim.priced(pending);
      check(ready);
      // The poster has read the answer: filler, then their own commitment to it.
      for (let i = 0; i < 6; i++) await f.commit(id, f.answer, rand32(), usableAt);
      const copyUsableAt = await f.commit(id, f.answer, f.posterSk, usableAt);
      expect(() => check(f.sim.snapshot())).toThrow(/ran out of gas budget/);
      f.sim.time = copyUsableAt - 1n;
      await f.asSolver().call('submit', id, SOLVER, usableAt);
      expect(f.sim.night().paid).toEqual([{ to: Buffer.from(SOLVER.bytes).toString('hex'), amount: REWARD }]);
    });

    it('needs the full delay, whatever time is claimed', async () => {
      const f = await setup();
      const { id } = await f.post();
      const now = nowSec();
      await expectRejects(() => f.commit(id, f.answer, f.solverSk, now, now + COMMIT_DELAY - 1n), 'usable too soon');
      await expectRejects(() => f.commit(id, f.answer, f.solverSk, now, 0n), 'usable too soon');
      const usableAt = await f.commit(id, f.answer, f.solverSk, now);
      // Naming an earlier time than the one committed to doesn't help.
      await expectRejects(() => f.asSolver().call('submit', id, SOLVER, now), 'Commit to this answer first');
      f.sim.time = usableAt - 1n;
      await expectRejects(() => f.asSolver().call('submit', id, SOLVER, usableAt), 'The commitment is too recent');
    });

    it('binds the answer, the bounty and the solver, and cannot be postponed by a copy', async () => {
      const f = await setup();
      const { id } = await f.post();
      const { id: other } = await f.post();
      const usableAt = await f.commit(id);
      // Somebody copies the pending digest with a time years away.
      await f.sim.call('commit', pureCircuits.commitmentFor(id, f.solverSk, f.answer), usableAt + 100_000_000n);
      f.sim.time = usableAt;
      await expectRejects(() => f.asSolver().call('submit', other, SOLVER, usableAt), 'Commit to this answer first');
      await expectRejects(() => f.asSolver(f.answer, OTHER_PK, rand32()).call('submit', id, SOLVER, usableAt), 'Commit to this answer first');
      await f.asSolver().call('submit', id, SOLVER, usableAt);
      expect(f.sim.ledger().bounties.lookup(id).status).toEqual(Status.SOLVED);
    });

    it('is deployed with a delay of a second to an hour', async () => {
      const deploy = (delay: bigint) =>
        Sim.deploy({ contract: new Contract(bountyWitnesses), ledger, privateState: createBountyPrivateState(rand32()), args: [1n, 0n, delay] });
      await expectRejects(() => deploy(0n), 'Commit delay must be');
      await expectRejects(() => deploy(3601n), 'Commit delay must be');
      await deploy(3600n);
    });
  });

  describe('refund', () => {
    it('returns the reward to the poster after the deadline', async () => {
      const f = await setup();
      const { id } = await f.post(nowSec() + 2n);
      await expectRejects(() => f.asPoster().call('refund', id), 'Deadline has not passed');
      await sleep(3000);

      await f.asPoster().call('refund', id);
      const l = f.sim.ledger();
      expect(l.bounties.lookup(id).status).toEqual(Status.REFUNDED);
      expect(l.listings.lookup(id).title).toEqual(TITLE);
      expect(f.sim.night()).toEqual({ taken: 0n, paid: [{ to: POSTER_PK, amount: REWARD }] });
      await expectRejects(() => f.asPoster().call('refund', id), 'Bounty is closed');
    });

    it("sends the reward to the poster's wallet, whoever asks for the refund", async () => {
      const f = await setup();
      const { id } = await f.post();
      f.sim.time = nowSec() + 3601n;
      await f.asSolver(f.answer, OTHER_PK, rand32()).call('refund', id);
      expect(f.sim.night()).toEqual({ taken: 0n, paid: [{ to: POSTER_PK, amount: REWARD }] });
    });

    it('cannot refund a solved bounty', async () => {
      const f = await setup();
      const { id } = await f.post(nowSec() + 3600n);
      await f.solve(id);
      f.sim.time = nowSec() + 3601n;
      await expectRejects(() => f.asPoster().call('refund', id), 'Bounty is closed');
    });
  });

  // Every bounty's NIGHT sits in one contract balance, so nothing but the
  // contract's own books keeps one bounty from being paid out of another's.
  describe('one balance for every bounty', () => {
    it('holds exactly what the open bounties are owed, in any order, and pays each once', async () => {
      const f = await setup();
      const now = nowSec();
      const pk = pureCircuits.posterPublicKey(f.posterKey);
      const deadline = now + 3600n;
      const bounties: { id: Uint8Array; reward: bigint; usableAt: bigint; to: string }[] = [];
      let held = 0n;
      const books = () => {
        const { taken, paid } = f.sim.night();
        held += taken - paid.reduce((sum, p) => sum + p.amount, 0n);
        const owed = [...f.sim.ledger().bounties].reduce((sum, [, b]) => sum + (b.status === Status.OPEN ? b.reward : 0n), 0n);
        expect(held).toEqual(owed);
      };
      for (const reward of [100n, 1n, 2_500_000n, 100n, 7n, 10n ** 15n]) {
        const salt = rand32();
        f.sim.time = now;
        // Each bounty has its own refund wallet.
        const to = hex(rand32());
        await f.asPoster().call('postBounty', salt, reward, walletOf(to), pk, f.target, deadline, TITLE, DETAILS, now);
        books();
        const id = f.idFor(salt);
        bounties.push({ id, reward, usableAt: await f.commit(id, f.answer, f.solverSk, now), to });
      }
      const solve = (i: number) => {
        f.sim.time = bounties[i]!.usableAt;
        return f.asSolver().call('submit', bounties[i]!.id, SOLVER, bounties[i]!.usableAt);
      };
      const refund = (i: number) => {
        f.sim.time = deadline;
        return f.asSolver().call('refund', bounties[i]!.id);
      };
      for (const i of [3, 0, 5]) {
        await expectRejects(() => refund(i).then(() => refund(i)).then(() => undefined), 'Bounty is closed');
        expect(f.sim.night().paid).toEqual([{ to: bounties[i]!.to, amount: bounties[i]!.reward }]);
        books();
        await expectRejects(() => solve(i), 'Bounty is closed');
      }
      for (const i of [4, 1, 2]) {
        await solve(i);
        expect(f.sim.night().paid).toEqual([{ to: SOLVER_PK, amount: bounties[i]!.reward }]);
        books();
        await expectRejects(() => solve(i), 'Bounty is closed');
        await expectRejects(() => refund(i), 'Bounty is closed');
      }
      expect(held).toEqual(0n);
    });

    it("two refunds sent at once can't both land", async () => {
      const f = await setup();
      const { id } = await f.post();
      await f.post(); // its reward must stay
      f.sim.time = nowSec() + 3601n;
      const before = f.sim.snapshot();
      await f.asSolver().call('refund', id);
      const pending = f.sim.lastTranscript();
      f.sim.restore(before);
      await f.asPoster().call('refund', id);
      expect(() => f.sim.replay(pending)).toThrow('the ledger changed since this call was proved');
    });
  });

  describe('privacy', () => {
    it('keeps secrets and the answer out of public state', async () => {
      const f = await setup();
      const { id } = await f.post();
      await f.solve(id);
      const secrets: Record<string, Uint8Array> = {
        posterSk: f.posterSk,
        solverSk: f.solverSk,
        posterKey: fieldBytes(f.posterKey),
      };
      f.answer.forEach((m, i) => (secrets[`answer[${i}]`] = fieldBytes(m)));
      assertNotInPublicState(f.sim.ledger(), secrets);
    });
  });

  describe('off-chain helpers', () => {
    it('checkAnswer matches the in-circuit checker', async () => {
      const f: Fixture = await setup();
      expect(pureCircuits.checkAnswer(f.answer, f.target)).toBe(true);
      expect(pureCircuits.checkAnswer([1n, 2n, 3n, 4n], f.target)).toBe(false);
    });
  });
});
