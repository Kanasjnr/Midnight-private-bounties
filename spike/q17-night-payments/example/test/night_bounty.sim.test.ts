// Every money path and every guard, in memory: no network and no proofs.
import { describe, expect, it } from 'vitest';
import { Sim } from '../../../../src/test/sim.js';
import { Contract, Status, ledger, pureCircuits } from '../contract/managed/night_bounty/contract/index.js';

type PS = { sk: Uint8Array; answer: Uint8Array };
const witnesses = {
  secret: ({ privateState }: { privateState: PS }): [PS, Uint8Array] => [privateState, privateState.sk],
  answer: ({ privateState }: { privateState: PS }): [PS, Uint8Array] => [privateState, privateState.answer],
};
const rand = () => globalThis.crypto.getRandomValues(new Uint8Array(32));
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');
const NIGHT = '0'.repeat(64);
const REVIEWED = new Uint8Array(32);

async function setup() {
  const now = BigInt(Math.floor(Date.now() / 1000));
  const person = () => ({ sk: rand(), answer: rand(), wallet: { bytes: rand() } });
  const [poster, solver, other] = [person(), person(), person()];
  const sim = await Sim.deploy({ contract: new Contract<PS>(witnesses as never), ledger, privateState: poster as PS });
  sim.time = now;
  const as = (p: PS) => ((sim.privateState = p), sim);
  /** What the last call did with NIGHT: taken in, and paid to whom. */
  const moved = () => {
    const e = sim.lastContext!.callContext.currentQueryContext.effects;
    const night = (m: Map<{ tag: string; raw?: string }, bigint>) => [...m].flatMap(([t, v]) => (t.tag === 'unshielded' && t.raw === NIGHT ? [v] : []));
    const paid = [...e.claimedUnshieldedSpends].map(([[t, to], v]) => ({ night: (t as { raw?: string }).raw === NIGHT, to: JSON.stringify(to), amount: v }));
    return { in: night(e.unshieldedInputs as never), out: night(e.unshieldedOutputs as never), paid };
  };
  const post = async (amount: bigint, target: Uint8Array, id = rand()) => {
    await as(poster).call('post', id, amount, poster.wallet, now + 3600n, target);
    return id;
  };
  const status = (id: Uint8Array) => sim.ledger().bounties.lookup(id).status;
  return { sim, as, moved, post, status, poster, solver, other, now };
}
const expectPaid = (m: Awaited<ReturnType<typeof setup>>['moved'] extends () => infer R ? R : never, amount: bigint, wallet: { bytes: Uint8Array }) => {
  expect(m.in).toEqual([]);
  expect(m.out).toEqual([amount]);
  expect(m.paid).toHaveLength(1);
  expect(m.paid[0]).toMatchObject({ night: true, amount });
  expect(m.paid[0]!.to).toContain(hex(wallet.bytes));
};

describe('NIGHT bounties (in memory)', () => {
  it('posting takes exactly the reward, and pays nobody', async () => {
    const f = await setup();
    await f.post(100n, pureCircuits.answerHash(f.solver.answer));
    expect(f.moved()).toEqual({ in: [100n], out: [], paid: [] });
    await expect(f.post(0n, REVIEWED)).rejects.toThrow('Reward has no value');
  });

  it('a correct answer is paid to the solver at once, and only once', async () => {
    const f = await setup();
    const id = await f.post(100n, pureCircuits.answerHash(f.solver.answer));
    await expect(f.as(f.other).call('solve', id, f.other.wallet)).rejects.toThrow('Wrong answer');
    await f.as(f.solver).call('solve', id, f.solver.wallet);
    expectPaid(f.moved(), 100n, f.solver.wallet);
    await expect(f.as(f.solver).call('solve', id, f.solver.wallet)).rejects.toThrow('Bounty is closed');
    f.sim.time = f.now + 3600n;
    await expect(f.as(f.poster).call('refund', id)).rejects.toThrow('Bounty is closed');
  });

  it('reviewed work can only be claimed once accepted, by that contributor, once', async () => {
    const f = await setup();
    const id = await f.post(250n, REVIEWED);
    const me = pureCircuits.idOf(id, f.solver.sk);
    await expect(f.as(f.solver).call('claim', id, f.solver.wallet)).rejects.toThrow('Not accepted yet');
    await expect(f.as(f.solver).call('solve', id, f.solver.wallet)).rejects.toThrow('reviewed by its poster');
    await expect(f.as(f.solver).call('approve', id, me)).rejects.toThrow('Only the poster can accept');
    await f.as(f.poster).call('approve', id, me);
    expect(f.moved()).toEqual({ in: [], out: [], paid: [] });
    await expect(f.as(f.other).call('claim', id, f.other.wallet)).rejects.toThrow('Only the contributor can claim');
    f.sim.time = f.now + 3600n; // accepted work can't be refunded, even after the deadline
    await expect(f.as(f.poster).call('refund', id)).rejects.toThrow('Bounty is closed');
    await f.as(f.solver).call('claim', id, f.solver.wallet);
    expectPaid(f.moved(), 250n, f.solver.wallet);
    await expect(f.as(f.solver).call('claim', id, f.solver.wallet)).rejects.toThrow('Not accepted yet');
  });

  it("after the deadline anyone can refund it, but only to the poster's wallet, once", async () => {
    const f = await setup();
    const id = await f.post(100n, pureCircuits.answerHash(f.solver.answer));
    await expect(f.as(f.poster).call('refund', id)).rejects.toThrow('Deadline has not passed');
    f.sim.time = f.now + 3600n;
    await expect(f.as(f.solver).call('solve', id, f.solver.wallet)).rejects.toThrow('Deadline has passed');
    await f.as(f.other).call('refund', id);
    expectPaid(f.moved(), 100n, f.poster.wallet);
    await expect(f.as(f.other).call('refund', id)).rejects.toThrow('Bounty is closed');
  });

  it('bounties share one balance, but each pays only its own reward', async () => {
    const f = await setup();
    const target = pureCircuits.answerHash(f.solver.answer);
    const [small, large] = [await f.post(10n, target), await f.post(1_000n, target)];
    await f.as(f.solver).call('solve', small, f.solver.wallet);
    expectPaid(f.moved(), 10n, f.solver.wallet);
    expect(f.status(large)).toBe(Status.OPEN);
    f.sim.time = f.now + 3600n;
    await f.as(f.other).call('refund', large);
    expectPaid(f.moved(), 1_000n, f.poster.wallet);
  });
});
