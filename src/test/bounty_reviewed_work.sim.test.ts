// In-memory tests for the reviewed-work template, ported from spike Q13 and
// extended with what the template adds: listings and the deploy-time
// minimums, the derived bounty ID, `release` and the collect-by limit. Every
// window is checked with block-time comparisons only; the simulator's block
// time follows the wall clock, so the window tests use windows of a few
// seconds and sleep.

import { describe, expect, it } from 'vitest';
import { Sim, assertNotInPublicState, expectRejects, walletOf } from './sim.js';
import {
  CompactTypeBytes,
  CompactTypeVector,
  encodeContractAddress,
  persistentHash,
} from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import { Contract, ledger, pureCircuits, Status, type Terms } from '../../contract/managed/bounty_reviewed_work/contract/index.js';
import { bountyWitnesses, createBountyPrivateState, randomScalar } from '../../contract/witnesses.js';

const REWARD = 100n;
const SLACK = 3n;
// Long enough that no test below runs into it, except the ones that set their own.
const COLLECT = 60n;
const TITLE = 'Write a migration guide for the latest SDK';
const DETAILS = 'Cover every breaking change, with a before and after for each. Link the PR when done.';
const POSTER_PK = 'b0'.repeat(32); // coin public keys, hex, and the wallets' NIGHT addresses too
const CONTRIBUTOR_PK = 'a0'.repeat(32);
const OTHER_PK = 'c0'.repeat(32);
const ARBITER_PK = 'd0'.repeat(32);

const rand32 = (): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(32));
const hex = (u: Uint8Array): string => Buffer.from(u).toString('hex');
const nowSec = (): bigint => BigInt(Math.floor(Date.now() / 1000));
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
const pad32 = (label: string): Uint8Array => {
  const out = new Uint8Array(32);
  out.set(new TextEncoder().encode(label));
  return out;
};
const fieldBytes = (x: bigint): Uint8Array => {
  const b = new Uint8Array(32);
  for (let i = 0; i < 32; i++) b[i] = Number((x >> BigInt(8 * i)) & 0xffn);
  return b;
};

const CONTRIBUTOR = walletOf(CONTRIBUTOR_PK);
const OTHER = walletOf(OTHER_PK);

interface Options {
  minReward?: bigint;
  minWindow?: bigint;
  collect?: bigint;
  slack?: bigint;
}

async function setup({ minReward = 1n, minWindow = 0n, collect = COLLECT, slack = SLACK }: Options = {}) {
  const posterSk = rand32();
  const contributorSk = rand32();
  const otherSk = rand32();
  const arbiterSk = rand32();
  const posterKey = randomScalar(); // the poster's encryption secret, off-chain only
  const link = [randomScalar(), randomScalar(), randomScalar(), randomScalar()];
  const sim = await Sim.deploy({
    contract: new Contract(bountyWitnesses),
    ledger,
    privateState: createBountyPrivateState(posterSk),
    args: [minReward, minWindow, slack, collect],
    coinPublicKey: POSTER_PK,
  });
  const as = (pk: string, sk: Uint8Array, answer?: bigint[]) => {
    sim.as(pk).privateState = createBountyPrivateState(sk, answer);
    return sim;
  };
  const poster = () => as(POSTER_PK, posterSk);
  const contributor = () => as(CONTRIBUTOR_PK, contributorSk, link);
  const other = () => as(OTHER_PK, otherSk, link);
  const arbiter = () => as(ARBITER_PK, arbiterSk);

  const terms = (t: Partial<Terms> = {}): Terms => ({
    firstToClaim: true,
    deliveryWindow: 10n,
    reviewWindow: 10n,
    appealWindow: 10n,
    deadline: nowSec() + 120n,
    hasArbiter: false,
    arbiter: new Uint8Array(32),
    ...t,
  });
  const post = async (t: Partial<Terms> = {}, reward = REWARD, postedAt = nowSec() - 60n) => {
    const salt = rand32();
    const tt = terms(t);
    await poster().call('postWork', salt, reward, walletOf(POSTER_PK), pureCircuits.posterPublicKey(posterKey), tt, TITLE, DETAILS, postedAt);
    return { id: pureCircuits.bountyIdFor(salt, posterSk), salt, terms: tt };
  };
  const work = (id: Uint8Array) => sim.ledger().works.lookup(id);
  /** The per-bounty contributor pseudonym, worked out off chain the way an applicant would. */
  const pseudonym = (id: Uint8Array, sk: Uint8Array) =>
    persistentHash(new CompactTypeVector(4, new CompactTypeBytes(32)), [
      pad32('bounty:contributor'),
      encodeContractAddress(sim.address),
      id,
      sk,
    ]);
  /** The last call's payments of exactly `value` to `pk`. */
  const paid = (pk: string, value: bigint) => sim.night().paid.filter((p) => p.to === pk && p.amount === value);
  /** Claim in first-to-claim mode with a deliver-by at exactly now + window. */
  const claimed = async (t: Partial<Terms> = {}) => {
    const p = await post(t);
    await contributor().call('claim', p.id, nowSec() + p.terms.deliveryWindow);
    return p;
  };
  const submitted = async (t: Partial<Terms> = {}) => {
    const p = await claimed(t);
    await contributor().call('submit', p.id, nowSec() + p.terms.reviewWindow);
    return p;
  };

  return {
    sim, posterSk, contributorSk, otherSk, arbiterSk, posterKey, link,
    poster, contributor, other, arbiter, post, work, pseudonym, paid, claimed, submitted,
  };
}

describe('reviewed work (in memory)', () => {
  describe('0. deploy settings (review F2)', () => {
    it('refuses a slack or collect window of zero, or over a year', async () => {
      const YEAR = 31_536_000n;
      await expectRejects(() => setup({ slack: 0n }), 'Windows must be positive');
      await expectRejects(() => setup({ collect: 0n }), 'Windows must be positive');
      await expectRejects(() => setup({ slack: 86_401n }), 'Slack is over a day');
      await expectRejects(() => setup({ collect: 2n ** 64n - 1n }), 'Window is too long');
      await setup({ slack: 86_400n, collect: YEAR });
    });
  });

  describe('windows and slack (third audit, M1)', () => {
    it('refuses a window that slack could cut to nothing', async () => {
      const f = await setup({ slack: 900n });
      const t = { deliveryWindow: 1800n, reviewWindow: 1800n, deadline: nowSec() + 7200n };
      await expectRejects(() => f.post({ ...t, deliveryWindow: 1799n }), 'Window is too short');
      await expectRejects(() => f.post({ ...t, reviewWindow: 1799n }), 'Window is too short');
      await expectRejects(() => f.post({ ...t, hasArbiter: true, arbiter: rand32(), appealWindow: 1799n }), 'Appeal window is too short');
      await f.post({ ...t, hasArbiter: true, arbiter: rand32(), appealWindow: 1800n });
    });

    it('leaves approve nothing to disturb once the review window has passed (third audit, L3)', async () => {
      const f = await setup();
      const { id } = await f.submitted();
      f.sim.time = f.work(id).until;
      await expectRejects(() => f.poster().call('approve', id), 'Deadline has passed');
      await f.contributor().call('collect', id, CONTRIBUTOR);
      expect(f.work(id).status).toEqual(Status.PAID);
    });
  });

  describe('1. exclusive claim window', () => {
    it('accepts a deliver-by of now + window and records the claimer under a pseudonym', async () => {
      const f = await setup();
      const { id } = await f.post();
      const deliverBy = nowSec() + 10n;
      await f.contributor().call('claim', id, deliverBy);
      const w = f.work(id);
      expect(w.status).toEqual(Status.ASSIGNED);
      expect(w.until).toEqual(deliverBy);
      // The pseudonym an applicant computes off chain is the one the circuit stores.
      expect(hex(w.contributor)).toEqual(hex(f.pseudonym(id, f.contributorSk)));
      expect(hex(w.contributor)).not.toEqual(hex(f.contributorSk));
    });

    it('rejects a deliver-by later than now + window, or more than the slack earlier', async () => {
      const f = await setup();
      const { id } = await f.post();
      await expectRejects(() => f.contributor().call('claim', id, nowSec() + 10n + 5n), 'Window end is too late');
      await expectRejects(() => f.contributor().call('claim', id, nowSec() + 10n - SLACK - 3n), 'Window end is too early');
      expect(f.work(id).status).toEqual(Status.OPEN);
    });

    it('lets only one contributor hold the work', async () => {
      const f = await setup();
      const { id } = await f.claimed();
      await expectRejects(() => f.other().call('claim', id, nowSec() + 10n), 'Not open');
    });

    it('applicant mode: claiming is refused and only the poster can assign', async () => {
      const f = await setup();
      const { id } = await f.post({ firstToClaim: false });
      const applicant = f.pseudonym(id, f.contributorSk);
      await expectRejects(() => f.contributor().call('claim', id, nowSec() + 10n), 'The poster assigns this work');
      await expectRejects(() => f.other().call('assign', id, applicant, nowSec() + 10n), 'Only the poster can assign');
      // The poster can't shorten the window either: the same check applies.
      await expectRejects(() => f.poster().call('assign', id, applicant, nowSec() + 2n), 'Window end is too early');
      await f.poster().call('assign', id, applicant, nowSec() + 10n);
      expect(hex(f.work(id).contributor)).toEqual(hex(applicant));
      // The applicant, and nobody else, can now submit.
      await expectRejects(() => f.other().call('submit', id, nowSec() + 10n), 'Only the assigned contributor can submit');
      await f.contributor().call('submit', id, nowSec() + 10n);
      expect(f.work(id).status).toEqual(Status.SUBMITTED);
    });

    it('reopens for anyone once the delivery window runs out, and can be claimed again', async () => {
      const f = await setup();
      const { id } = await f.claimed({ deliveryWindow: 6n });
      await expectRejects(() => f.other().call('reopen', id), 'Deadline has not passed');
      await sleep(7);
      await expectRejects(() => f.contributor().call('submit', id, nowSec() + 10n), 'Deadline has passed');
      await f.other().call('reopen', id);
      expect(f.work(id).status).toEqual(Status.OPEN);
      expect(hex(f.work(id).contributor)).toEqual(hex(new Uint8Array(32)));
      await f.other().call('claim', id, nowSec() + 6n);
      expect(hex(f.work(id).contributor)).toEqual(hex(f.pseudonym(id, f.otherSk)));
    });

    it('closes claims once a full delivery window no longer fits before the final deadline', async () => {
      const f = await setup();
      const { id, terms } = await f.post({ deliveryWindow: 30n, deadline: nowSec() + 20n });
      // A full window would end past the deadline; ending at the deadline is a window cut short.
      await expectRejects(() => f.contributor().call('claim', id, terms.deadline + 10n), 'Past the final deadline');
      await expectRejects(() => f.contributor().call('claim', id, terms.deadline), 'Window end is too early');
    });
  });

  describe('2. review clock', () => {
    it('stores the submission encrypted to the poster, with a review-by inside the window', async () => {
      const f = await setup();
      const { id } = await f.claimed();
      // The contributor would like a short review; the lower bound stops that.
      await expectRejects(() => f.contributor().call('submit', id, nowSec() + 2n), 'Window end is too early');
      await expectRejects(() => f.contributor().call('submit', id, nowSec() + 30n), 'Window end is too late');
      const reviewBy = nowSec() + 10n;
      await f.contributor().call('submit', id, reviewBy);
      const w = f.work(id);
      expect(w.status).toEqual(Status.SUBMITTED);
      expect(w.until).toEqual(reviewBy);
      const d = f.sim.ledger().submissions.lookup(id);
      expect(d.c).not.toEqual(f.link);
      expect(pureCircuits.decrypt(d, f.posterKey, id)).toEqual(f.link);
    });

    it('lets only the poster approve', async () => {
      const f = await setup();
      const { id } = await f.submitted();
      await expectRejects(() => f.contributor().call('approve', id), 'Only the poster can approve');
      await expectRejects(() => f.other().call('approve', id), 'Only the poster can approve');
      await f.poster().call('approve', id);
      expect(f.work(id).status).toEqual(Status.APPROVED);
    });

    it('silence pays: collect waits for approval or for the review window to end', async () => {
      const f = await setup();
      const { id } = await f.submitted({ reviewWindow: 6n });
      await expectRejects(() => f.contributor().call('collect', id, CONTRIBUTOR), 'Not approved, and the review window is still open');
      await sleep(7);
      // The poster missed the window: too late to reject.
      await expectRejects(() => f.poster().call('reject', id, nowSec() + 10n), 'Deadline has passed');
      await f.contributor().call('collect', id, CONTRIBUTOR);
      expect(f.work(id).status).toEqual(Status.PAID);
      expect(f.paid(CONTRIBUTOR_PK, REWARD)).toHaveLength(1);
    });
  });

  describe('3. collect', () => {
    it('pays the whole reward to the contributor’s wallet, once', async () => {
      const f = await setup();
      const { id } = await f.submitted();
      await f.poster().call('approve', id);
      await expectRejects(() => f.other().call('collect', id, OTHER), 'Only the contributor can collect');
      await f.contributor().call('collect', id, CONTRIBUTOR);
      expect(f.sim.night()).toEqual({ taken: 0n, paid: [{ to: CONTRIBUTOR_PK, amount: REWARD }] });
      expect(f.work(id).status).toEqual(Status.PAID);
      await expectRejects(() => f.contributor().call('collect', id, CONTRIBUTOR), 'Not approved, and the review window is still open');
    });

  });

  describe('4. arbiter', () => {
    const withArbiter = (f: Awaited<ReturnType<typeof setup>>, t: Partial<Terms> = {}) =>
      f.submitted({ hasArbiter: true, arbiter: pureCircuits.arbiterId(f.arbiterSk), ...t });

    it('needs an appeal window when there is an arbiter', async () => {
      const f = await setup();
      await expectRejects(
        () => f.post({ hasArbiter: true, arbiter: pureCircuits.arbiterId(f.arbiterSk), appealWindow: 0n }),
        'Appeal window is too short',
      );
    });

    it('a rejection waits out the appeal window, and only the arbiter can overturn it', async () => {
      const f = await setup();
      const { id } = await withArbiter(f);
      await expectRejects(() => f.contributor().call('reject', id, nowSec() + 10n), 'Only the poster can reject');
      // The poster can't shorten the appeal window.
      await expectRejects(() => f.poster().call('reject', id, nowSec() + 2n), 'Window end is too early');
      await f.poster().call('reject', id, nowSec() + 10n);
      expect(f.work(id).status).toEqual(Status.REJECTED);
      await expectRejects(() => f.other().call('reopen', id), 'Deadline has not passed');
      await expectRejects(() => f.poster().call('overturn', id), 'Only the arbiter can overturn');
      await expectRejects(() => f.contributor().call('overturn', id), 'Only the arbiter can overturn');
      await f.arbiter().call('overturn', id);
      expect(f.work(id).status).toEqual(Status.APPROVED);
      await f.contributor().call('collect', id, CONTRIBUTOR);
      expect(f.paid(CONTRIBUTOR_PK, REWARD)).toHaveLength(1);
    });

    it('after the appeal window, anyone can reopen and the arbiter can no longer overturn', async () => {
      const f = await setup();
      const { id } = await withArbiter(f, { appealWindow: 6n });
      await f.poster().call('reject', id, nowSec() + 6n);
      await sleep(7);
      await expectRejects(() => f.arbiter().call('overturn', id), 'Deadline has passed');
      await f.other().call('reopen', id);
      expect(f.work(id).status).toEqual(Status.OPEN);
    });

    it('without an arbiter, a rejection reopens the work at once', async () => {
      const f = await setup();
      const { id } = await f.submitted();
      await f.poster().call('reject', id, 0n);
      expect(f.work(id).status).toEqual(Status.OPEN);
      await expectRejects(() => f.arbiter().call('overturn', id), 'Only the arbiter can overturn');
    });
  });

  describe('5. refund', () => {
    it('pays the poster back after the final deadline when nobody delivered', async () => {
      const f = await setup();
      const { id } = await f.post({ deadline: nowSec() + 3n });
      await expectRejects(() => f.poster().call('refund', id), 'Deadline has not passed');
      await sleep(7);
      // Anyone can send it; the money still goes to the poster.
      await f.other().call('refund', id);
      expect(f.work(id).status).toEqual(Status.REFUNDED);
      expect(f.paid(POSTER_PK, REWARD)).toHaveLength(1);
    });

    it('refunds an assignment that ran out, but never submitted work', async () => {
      const f = await setup();
      const a = await f.claimed({ deliveryWindow: 6n, deadline: nowSec() + 7n });
      const s = await setup();
      const b = await s.submitted({ deliveryWindow: 6n, reviewWindow: 30n, deadline: nowSec() + 7n });
      await sleep(8);
      await f.poster().call('refund', a.id);
      expect(f.work(a.id).status).toEqual(Status.REFUNDED);
      await expectRejects(() => s.poster().call('refund', b.id), 'Still collectable');
      // The submitted work can still be approved and collected after the deadline.
      await s.poster().call('approve', b.id);
      await s.contributor().call('collect', b.id, CONTRIBUTOR);
      expect(s.paid(CONTRIBUTOR_PK, REWARD)).toHaveLength(1);
    });
  });

  describe('one balance for every reward', () => {
    it('a payment only ever uses its own reward, and only once', async () => {
      const f = await setup();
      const a = await f.submitted();
      const b = await f.post({}, 40n);
      const c = await f.post({ deadline: nowSec() + 1000n }, 999n);
      expect(f.sim.night()).toEqual({ taken: 999n, paid: [] });
      await f.poster().call('approve', a.id);
      expect(f.sim.night()).toEqual({ taken: 0n, paid: [] });
      await f.contributor().call('collect', a.id, CONTRIBUTOR);
      expect(f.sim.night().paid).toEqual([{ to: CONTRIBUTOR_PK, amount: REWARD }]);
      f.sim.time = nowSec() + 500n; // past every window of a and b
      await expectRejects(() => f.other().call('refund', a.id), 'Not refundable');
      await expectRejects(() => f.contributor().call('collect', a.id, CONTRIBUTOR), 'Not approved');
      await f.other().call('refund', b.id);
      expect(f.sim.night().paid).toEqual([{ to: POSTER_PK, amount: 40n }]);
      await expectRejects(() => f.other().call('refund', b.id), 'Not refundable');
      await expectRejects(() => f.contributor().call('collect', b.id, CONTRIBUTOR), 'Only the contributor can collect');
      await expectRejects(() => f.other().call('refund', c.id), 'Deadline has not passed');
    });

    it('an accepted contributor can pick any wallet to be paid to', async () => {
      const f = await setup();
      const { id } = await f.submitted();
      await f.poster().call('approve', id);
      const to = hex(rand32());
      await f.contributor().call('collect', id, walletOf(to));
      expect(f.sim.night().paid).toEqual([{ to, amount: REWARD }]);
    });
  });

  describe('6. what the template adds', () => {
    it('lists the title, question and post time, and derives the ID from the salt', async () => {
      const f = await setup();
      const postedAt = nowSec() - 60n;
      const { id, salt } = await f.post({}, REWARD, postedAt);
      const listing = f.sim.ledger().listings.lookup(id);
      expect(listing).toEqual({ title: TITLE, details: DETAILS, postedAt });
      // Someone copying the salt gets a different ID under their own secret.
      expect(hex(pureCircuits.bountyIdFor(salt, f.otherSk))).not.toEqual(hex(id));
      await expectRejects(() => f.post({}, REWARD, nowSec() - 900n), 'Post time is too old');
    });

    it('enforces the deploy-time minimum reward and minimum open window', async () => {
      const f = await setup({ minReward: 50n, minWindow: 3600n });
      await expectRejects(() => f.post({ deadline: nowSec() + 7200n }, 49n), 'Reward is below the minimum');
      await expectRejects(() => f.post({ deadline: nowSec() + 3000n }), 'Deadline is too soon');
      await f.post({ deadline: nowSec() + 7200n }, 50n);
    });

    it('caps every window at a year', async () => {
      const f = await setup();
      await expectRejects(() => f.post({ deliveryWindow: 31536001n }), 'Window is too long');
      await expectRejects(() => f.post({ reviewWindow: 31536001n }), 'Window is too long');
      await expectRejects(() => f.post({ appealWindow: 31536001n }), 'Window is too long');
    });

    it('release: gives notice, during which a delivery still counts (third audit, M2)', async () => {
      const f = await setup();
      const { id } = await f.claimed();
      const now = nowSec();
      await expectRejects(() => f.contributor().call('release', id, now + 7n), 'Only the poster can release');
      await expectRejects(() => f.poster().call('release', id, now), 'Notice is too short');
      await expectRejects(() => f.poster().call('release', id, f.work(id).until), 'Already ends by then');
      f.sim.time = now;
      await f.poster().call('release', id, now + SLACK);
      expect(f.work(id).status).toEqual(Status.ASSIGNED);
      expect(f.sim.ledger().notices.lookup(id)).toEqual(now + SLACK);
      f.sim.time = now + 1n;
      await expectRejects(() => f.poster().call('release', id, now + SLACK), 'Notice was already given');
      await expectRejects(() => f.other().call('reopen', id), 'Deadline has not passed');
      await f.contributor().call('submit', id, now + 1n + 10n);
      expect(f.work(id).status).toEqual(Status.SUBMITTED);
    });

    it('release: once the notice runs out, anyone can reopen and claim', async () => {
      const f = await setup();
      const { id } = await f.claimed({ deadline: nowSec() + 1000n });
      const now = nowSec();
      f.sim.time = now;
      await f.poster().call('release', id, now + SLACK);
      f.sim.time = now + SLACK;
      await f.other().call('reopen', id);
      await expectRejects(() => f.contributor().call('submit', id, now + SLACK + 10n), 'Not assigned');
      await f.other().call('claim', id, now + SLACK + 10n);
      expect(hex(f.work(id).contributor)).toEqual(hex(f.pseudonym(id, f.otherSk)));
      // The new claim starts with no notice on it.
      expect(f.sim.ledger().notices.member(id)).toBe(false);
      await expectRejects(() => f.contributor().call('reopen', id), 'Deadline has not passed');
    });

    it("release: can't knock out a submit that was already proved (code review of the M2 fix)", async () => {
      const f = await setup();
      const { id } = await f.claimed();
      const now = nowSec();
      f.sim.time = now;
      // Prove a submit, then land the poster's release before it.
      const before = f.sim.snapshot();
      await f.contributor().call('submit', id, now + 10n);
      const pending = f.sim.lastTranscript();
      f.sim.restore(before);
      await f.poster().call('release', id, now + SLACK);
      f.sim.replay(pending);
      expect(f.work(id).status).toEqual(Status.SUBMITTED);
      // The replay does catch a real conflict: the same submit can't land twice.
      expect(() => f.sim.replay(pending)).toThrow('the ledger changed since this call was proved');
    });

    it('release: an old notice does not cut an appeal window short', async () => {
      const f = await setup();
      const arbiterSk = rand32();
      const { id } = await f.claimed({ hasArbiter: true, arbiter: pureCircuits.arbiterId(arbiterSk), appealWindow: 10n });
      const now = nowSec();
      f.sim.time = now;
      await f.poster().call('release', id, now + SLACK);
      await f.contributor().call('submit', id, now + 10n);
      await f.poster().call('reject', id, now + 10n);
      f.sim.time = now + SLACK;
      await expectRejects(() => f.other().call('reopen', id), 'Deadline has not passed');
      f.sim.time = now + 10n;
      await f.other().call('reopen', id);
    });

    it('release: not once work is submitted, and not in applicant mode', async () => {
      const f = await setup();
      const { id } = await f.submitted();
      await expectRejects(() => f.poster().call('release', id, nowSec() + 4n), 'Nothing to release');
      const p = await f.post({ firstToClaim: false });
      await f.poster().call('assign', p.id, f.pseudonym(p.id, f.contributorSk), nowSec() + 10n);
      await expectRejects(() => f.poster().call('release', p.id, nowSec() + 4n), 'Only first-to-claim work can be released');
    });

    it('collect-by: approved work left uncollected goes back to the poster', async () => {
      const f = await setup({ collect: 3n });
      const { id } = await f.submitted({ reviewWindow: 6n });
      await f.poster().call('approve', id);
      await expectRejects(() => f.poster().call('refund', id), 'Still collectable');
      // review-by (6 s) plus collect-by (3 s) has to pass.
      await sleep(10);
      await expectRejects(() => f.contributor().call('collect', id, CONTRIBUTOR), 'Past the collect-by time');
      await f.other().call('refund', id);
      expect(f.work(id).status).toEqual(Status.REFUNDED);
      expect(f.paid(POSTER_PK, REWARD)).toHaveLength(1);
    });

    it('collect-by: unreviewed work is the contributor’s to collect first, then the poster’s', async () => {
      // Margins of several seconds, so a slow call on a loaded machine doesn't
      // land on the wrong side of a window.
      const f = await setup({ collect: 8n });
      const a = await f.submitted({ reviewWindow: 6n });
      const b = await f.submitted({ reviewWindow: 6n });
      await sleep(7);
      // Past review-by, inside collect-by: silence pays, and the poster can't take it back.
      await expectRejects(() => f.poster().call('refund', a.id), 'Still collectable');
      await f.contributor().call('collect', a.id, CONTRIBUTOR);
      expect(f.work(a.id).status).toEqual(Status.PAID);
      // Past b's review-by (6 s) plus collect-by (8 s).
      await sleep(Math.max(0, Number(f.work(b.id).until + 9n - nowSec())));
      await expectRejects(() => f.contributor().call('collect', b.id, CONTRIBUTOR), 'Past the collect-by time');
      await f.poster().call('refund', b.id);
      expect(f.work(b.id).status).toEqual(Status.REFUNDED);
    });
  });

  describe('7. application codes', () => {
    it('gives the applicant and the poster the same key, bound to the bounty', async () => {
      const f = await setup();
      const { id } = await f.post();
      const e = randomScalar();
      const posterPk = pureCircuits.posterPublicKey(f.posterKey);
      const applicant = pureCircuits.applicationKey(e, posterPk, id);
      const poster = pureCircuits.applicationKey(f.posterKey, pureCircuits.posterPublicKey(e), id);
      expect(poster).toEqual(applicant);
      // Another bounty, or another ephemeral key, gives another key.
      expect(pureCircuits.applicationKey(e, posterPk, rand32())).not.toEqual(applicant);
      expect(pureCircuits.applicationKey(randomScalar(), posterPk, id)).not.toEqual(applicant);
    });
  });

  describe('privacy (in memory)', () => {
    it('keeps every secret and the submission out of public state', async () => {
      const f = await setup();
      const { id } = await f.submitted({ hasArbiter: true, arbiter: pureCircuits.arbiterId(f.arbiterSk) });
      await f.poster().call('approve', id);
      await f.contributor().call('collect', id, CONTRIBUTOR);
      const secrets: Record<string, Uint8Array> = {
        posterSk: f.posterSk,
        contributorSk: f.contributorSk,
        arbiterSk: f.arbiterSk,
        posterKey: fieldBytes(f.posterKey),
      };
      f.link.forEach((m, i) => (secrets[`link[${i}]`] = fieldBytes(m)));
      assertNotInPublicState(f.sim.ledger(), secrets);
    });
  });
});
