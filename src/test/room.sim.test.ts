// A pending call that left room in its limit (contract/room.ts) still fits it
// after a poster has added entries to stop it, in all four contracts (fifth
// audit, H1). Each case also shows that the usual limit doesn't hold.

import { describe, expect, it } from 'vitest';
import * as Factor from '../../contract/managed/bounty_factor/contract/index.js';
import * as Preimage from '../../contract/managed/bounty_preimage/contract/index.js';
import * as Signed from '../../contract/managed/bounty_signed_record/contract/index.js';
import * as Work from '../../contract/managed/bounty_reviewed_work/contract/index.js';
import { ROOM, withLimit } from '../../contract/room.js';
import { signRecord } from '../../contract/signing.js';
import { bountyWitnesses, createBountyPrivateState, randomScalar } from '../../contract/witnesses.js';
import { Sim, walletOf } from './sim.js';

/* eslint-disable @typescript-eslint/no-explicit-any -- the four contracts take different arguments */
const rand32 = () => globalThis.crypto.getRandomValues(new Uint8Array(32));
const NOW = BigInt(Math.floor(Date.now() / 1000));
const POSTER = walletOf('b0'.repeat(32));
const SOLVER = walletOf('a0'.repeat(32));
const DELAY = 600n;
const psk = rand32();
const ssk = rand32();
const posterPk = Preimage.pureCircuits.posterPublicKey(randomScalar());
const issuer = randomScalar();

interface Board {
  sim: any;
  post: () => Promise<Uint8Array>;
  /** Something else anyone can add, if there is anything. */
  other?: () => Promise<unknown>;
}

async function board(Contract: any, ledger: any, args: bigint[], circuit: string, rest: () => unknown[]): Promise<Board> {
  const sim: any = await Sim.deploy({ contract: new Contract(bountyWitnesses), ledger, privateState: createBountyPrivateState(psk), args: args as never });
  sim.time = NOW;
  const post = async () => {
    const salt = rand32();
    sim.privateState = createBountyPrivateState(psk);
    await sim.call(circuit, salt, 100n, POSTER, posterPk, ...rest(), sim.time - 60n);
    return Preimage.pureCircuits.bountyIdFor(salt, psk);
  };
  return { sim, post };
}

/** Commits to `answer`, waits, and returns the submit. */
async function committed(b: Board, id: Uint8Array, answer: bigint[]) {
  const usableAt = NOW + DELAY + 300n;
  await b.sim.call('commit', Preimage.pureCircuits.commitmentFor(id, ssk, answer), usableAt);
  b.sim.time = usableAt;
  b.other = () => b.sim.call('commit', randomScalar(), b.sim.time + DELAY + 60n);
  return () => {
    b.sim.privateState = createBountyPrivateState(ssk, answer);
    return b.sim.call('submit', id, SOLVER, usableAt);
  };
}

const terms = { firstToClaim: true, deliveryWindow: 1800n, reviewWindow: 1800n, appealWindow: 0n, deadline: NOW + 9000n, hasArbiter: false, arbiter: new Uint8Array(32) };
const workBoard = () => board(Work.Contract, Work.ledger, [1n, 0n, 900n, 7_776_000n], 'postWork', () => [terms, 't', 'd']);
const works = (sim: any, id: Uint8Array) => async () => {
  sim.privateState = createBountyPrivateState(ssk, [1n, 2n, 3n, 4n]);
  await sim.call('submit', id, sim.time + 1800n);
};

const CASES: Record<string, () => Promise<{ b: Board; ready: (id: Uint8Array) => Promise<() => Promise<unknown>> }>> = {
  'preimage submit': async () => {
    const answer = [1n, 2n, 3n, 4n];
    const b = await board(Preimage.Contract, Preimage.ledger, [1n, 0n, DELAY], 'postBounty', () => [Preimage.pureCircuits.answerHash(answer), NOW + 7200n, 't', 'd']);
    return { b, ready: (id) => committed(b, id, answer) };
  },
  'factor submit': async () => {
    const b = await board(Factor.Contract, Factor.ledger, [1n, 0n, DELAY], 'postBounty', () => [15n, NOW + 7200n, 't', 'd']);
    return { b, ready: (id) => committed(b, id, [3n, 5n, 0n, 0n]) };
  },
  'signed record submit': async () => {
    const record = [7n, 5000n, 1n, 2n];
    const b = await board(Signed.Contract, Signed.ledger, [1n, 0n], 'postBounty', () => [Signed.pureCircuits.publicKey(issuer), 7n, 1n, 100n, NOW + 7200n, 't', 'd']);
    const signature = await signRecord(issuer, record);
    return {
      b,
      ready: async (id) => () => {
        b.sim.privateState = createBountyPrivateState(rand32(), record, signature);
        return b.sim.call('submit', id, SOLVER);
      },
    };
  },
  'reviewed work submit': async () => {
    const b = await workBoard();
    return {
      b,
      ready: async (id) => {
        b.sim.privateState = createBountyPrivateState(ssk);
        await b.sim.call('claim', id, NOW + 1800n);
        return works(b.sim, id);
      },
    };
  },
  'reviewed work collect': async () => {
    const b = await workBoard();
    return {
      b,
      ready: async (id) => {
        b.sim.privateState = createBountyPrivateState(ssk);
        await b.sim.call('claim', id, NOW + 1800n);
        await works(b.sim, id)();
        b.sim.privateState = createBountyPrivateState(psk);
        await b.sim.call('approve', id);
        return () => {
          b.sim.privateState = createBountyPrivateState(ssk);
          return b.sim.call('collect', id, SOLVER);
        };
      },
    };
  },
};

describe('a pending call with room in its limit', () => {
  for (const [name, make] of Object.entries(CASES)) {
    it(`${name}: 30 more entries don't stop it, on boards of 1, 2 and 6`, async () => {
      let stopped = 0;
      for (const size of [1, 2, 6]) {
        const { b, ready } = await make();
        let id = await b.post();
        for (let i = 1; i < size; i++) id = await b.post();
        const send = await ready(id);
        const before = b.sim.snapshot();
        await send();
        const pending = b.sim.lastTranscript();
        b.sim.restore(before);
        const usual = b.sim.priced(pending);
        const roomy = b.sim.priced(pending, (gas: Parameters<typeof withLimit>[0]) => withLimit(gas, ROOM));
        for (let i = 0; i < 30; i++) {
          await (b.other && i % 3 === 2 ? b.other() : b.post());
          roomy(b.sim.snapshot());
          try {
            usual(b.sim.snapshot());
          } catch (err) {
            expect(String(err)).toContain('ran out of gas budget');
            stopped++;
          }
        }
      }
      expect(stopped).toBeGreaterThan(0);
    });
  }
});
