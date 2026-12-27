// What a dishonest deployer can write into a board's starting state, and the
// check that refuses it (third audit). A deploy carries the finished state, so
// nothing forces a deployer to run the constructor.
import { describe, expect, it } from 'vitest';
import { ChargedState, StateValue } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import * as Preimage from '../../contract/managed/bounty_preimage/contract/index.js';
import * as Work from '../../contract/managed/bounty_reviewed_work/contract/index.js';
import { bountyWitnesses, createBountyPrivateState, randomScalar } from '../../contract/witnesses.js';
import { startingState, type Template } from '../../contract/deploy.js';
import { Sim } from './sim.js';

const rand32 = () => globalThis.crypto.getRandomValues(new Uint8Array(32));
const color = rand32();

const PREIMAGE: Template<Preimage.Ledger> = {
  contract: new Preimage.Contract(bountyWitnesses),
  ledger: Preimage.ledger,
  args: (s) => [s.rewardColor, s.minReward, s.minWindow, s.commitDelay],
};
const WORK: Template<Work.Ledger> = {
  contract: new Work.Contract(bountyWitnesses),
  ledger: Work.ledger,
  args: (s) => [s.rewardColor, s.minReward, s.minWindow, s.slack, s.collectWindow],
};

const stateOf = (sim: unknown) => (sim as { state: ChargedState }).state;
const preimageBoard = () =>
  Sim.deploy({ contract: new Preimage.Contract(bountyWitnesses), ledger: Preimage.ledger, privateState: createBountyPrivateState(rand32()), args: [color, 10n, 1800n, 120n] });
const workBoard = () =>
  Sim.deploy({ contract: new Work.Contract(bountyWitnesses), ledger: Work.ledger, privateState: createBountyPrivateState(rand32()), args: [color, 1n, 0n, 900n, 7_776_000n] });

/** The state with the cell at `index` rewritten. */
function withCell(data: ChargedState, index: number, change: (cell: { value: Uint8Array[]; alignment: unknown[] }) => unknown): ChargedState {
  let out = StateValue.newArray();
  data.state.asArray()!.forEach((v, i) => {
    out = out.arrayPush(i === index ? StateValue.newCell(change(v.asCell() as never) as never) : v);
  });
  return new ChargedState(out);
}

describe('a board joined by address', () => {
  it('is accepted as its constructor made it, whoever deployed it', async () => {
    expect((await startingState(stateOf(await preimageBoard()), PREIMAGE))?.commitDelay).toEqual(120n);
    expect((await startingState(stateOf(await workBoard()), WORK))?.collectWindow).toEqual(7_776_000n);
  });

  it('is refused when a setting is stored in a shape its proofs would reject', async () => {
    const honest = stateOf(await workBoard());
    // collectWindow, as a 16-byte value: it decodes to the same number, but
    // every collect proof would fail, locking the reward for delivered work.
    const one = (c: { alignment: unknown[] }) => ({ ...c, value: [new Uint8Array([1])] });
    const at = honest.state.asArray()!.findIndex((v, i) => v.type() === 'cell' && Work.ledger(withCell(honest, i, one)).collectWindow === 1n);
    expect(at).toBeGreaterThanOrEqual(0);
    const rigged = withCell(honest, at, (c) => ({ value: c.value, alignment: [{ tag: 'atom', value: { tag: 'bytes', length: 16 } }] }));
    expect(Work.ledger(rigged).collectWindow).toEqual(Work.ledger(honest).collectWindow);
    expect(await startingState(rigged, WORK)).toBeNull();
    // And when a setting is one the constructor refuses.
    expect(await startingState(withCell(honest, at, (c) => ({ ...c, value: [new Uint8Array([])] })), WORK)).toBeNull();
  });

  it('is refused when it starts with bounties already on it', async () => {
    const sim = await preimageBoard();
    const now = BigInt(Math.floor(Date.now() / 1000));
    await sim.call('postBounty', rand32(), { nonce: rand32(), color, value: 10n }, Preimage.pureCircuits.posterPublicKey(randomScalar()), 5n, now + 3600n, 't', 'd', now);
    expect(await startingState(stateOf(sim), PREIMAGE)).toBeNull();
  });
});
