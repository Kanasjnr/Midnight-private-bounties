// @vitest-environment node
//
// The activity feed's state comparison, on real states from the compiled
// factor contract: a post, then a solve, read back as two events naming the
// bounty, with the oldest state only as context.
import { describe, expect, it } from "vitest";
import { createCircuitContext, createConstructorContext, sampleContractAddress } from "@midnightntwrk/midnight-js-protocol/v9/compact-runtime";
import * as Factor from "../../../contract/managed/bounty_factor/contract/index.js";
import { posterKeyFor } from "../../../contract/keys.js";
import { witnesses } from "../../../contract/witnesses.js";
import { newPrivateState } from "@/midnight/private-bounties-api";
import { factorAnswer } from "~/midnight/verified-api";
import { eventsFrom, snapshot, wording, type Step } from "~/midnight/activity";

const ADDRESS = sampleContractAddress();
const REWARD = 100_000_000n; // 100 NIGHT in STAR
const POSTER_WALLET = { bytes: new Uint8Array(32).fill(0xb1) };
const WORKER_WALLET = { bytes: new Uint8Array(32).fill(0xa1) };
const nowSec = () => BigInt(Math.floor(Date.now() / 1000));

describe("activity feed", () => {
  it("reports notice on a claim, which leaves the status alone", () => {
    const step = (circuit: string, at: number, notice: bigint | null): Step => ({
      kind: "work", address: ADDRESS, circuit, at, hash: `h${at}`, bounties: new Map([["ab", { title: "Guide", reward: 5n, status: 1, notice, contributor: null }]]),
    });
    const events = eventsFrom([step("release", 2, 900n), step("claim", 1, null)]);
    expect(events.map((e) => wording(e, "worker"))).toEqual(["Your time was cut short: deliver soon"]);
  });

  it("names the bounty each action touched", async () => {
    const poster = newPrivateState();
    const c = new Factor.Contract(witnesses);
    let data = (await c.initialState(createConstructorContext(poster, "b0".repeat(32)), 1n, 0n, 60n)).currentContractState.data;
    const ctx = (circuitId: string, pk: string, privateState: typeof poster) =>
      createCircuitContext({ circuitId, contractAddress: ADDRESS, coinPublicKeyOrZswapState: pk, contractState: data, privateState, time: Number(time) });
    let time = nowSec();
    const step = (circuit: string, at: number): Step => ({ kind: "factor", address: ADDRESS, circuit, at, hash: `h${at}`, bounties: snapshot("factor", ADDRESS, data) });
    const steps: Step[] = [step("deploy", 1)];

    const salt = crypto.getRandomValues(new Uint8Array(32));
    const id = Factor.pureCircuits.bountyIdFor(salt, poster.sk);
    const key = await posterKeyFor(poster.posterSeed!, ADDRESS, id);
    const N = 2147483647n * 2147483629n;
    data = (
      await c.impureCircuits.postBounty(
        ctx("postBounty", "b0".repeat(32), poster),
        salt, REWARD, POSTER_WALLET, Factor.pureCircuits.posterPublicKey(key), N, nowSec() + 3600n, "Factor it", "Two primes.", nowSec() - 60n,
      )
    ).context.callContext.currentQueryContext.state as typeof data;
    steps.unshift(step("postBounty", 2));

    const solver = { ...newPrivateState(), answer: factorAnswer("2147483647", "2147483629") };
    const usableAt = nowSec() + 65n;
    const digest = Factor.pureCircuits.commitmentFor(id, solver.sk, solver.answer);
    data = (await c.impureCircuits.commit(ctx("commit", "a0".repeat(32), solver), digest, usableAt)).context.callContext.currentQueryContext.state as typeof data;
    time = usableAt;
    data = (await c.impureCircuits.submit(ctx("submit", "a0".repeat(32), solver), id, WORKER_WALLET, usableAt)).context.callContext.currentQueryContext.state as typeof data;
    steps.unshift(step("submit", 3));

    const events = eventsFrom(steps);
    expect(events.map((e) => [e.text, e.title, e.reward])).toEqual([
      ["Solved and paid", "Factor it", REWARD],
      ["New bounty", "Factor it", REWARD],
      ["Factor bounties added to the board", null, null],
    ]);
    // Without the step before it, the oldest action is context only.
    expect(eventsFrom(steps.slice(0, 2)).map((e) => e.text)).toEqual(["Solved and paid"]);

    // The same history in the words of the poster and of the solver.
    expect(events.map((e) => wording(e, "poster"))).toEqual(["Solved: the answer is ready to read", "You posted it with 100 NIGHT", null]);
    expect(events.map((e) => wording(e, "solver"))).toEqual(["You solved it and were paid", null, null]);
  });
});
