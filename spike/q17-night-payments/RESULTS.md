# Spike Q17: bounties paid in NIGHT

**Question:** can the bounty contract hold NIGHT itself, taken from the connected wallet when a bounty
is posted, and pay it to whoever earned it, with no token of our own?

**Answer: yes, on a local Ledger 9 network with test wallets.** Posting and locking the reward is one
transaction. A correct answer is paid in the same transaction as the answer. Accepted work is
claimed. An expired bounty goes back to the poster's wallet. **Not run yet with a browser wallet
(1AM), or on Preview or Preprod.**

## Setup

- `example/contract/night_bounty.compact`: only the money paths. The answer's encryption, the commit
  step and the review windows are left out, because they don't change.
- Compact 0.37.0, Midnight.js 6.0.0, node 2.1.101, indexer 4.4.101, proof server 9.0.2, 2026-12-28.
- Two of the devnet's funded wallets, Alice (poster) and Bob (solver, contributor).

## Results

| Test | What happened | Result |
|---|---|---|
| N1 verified answer | Alice posts 100 NIGHT, and her balance drops by exactly 100. Bob's correct answer raises his by exactly 100 | ✅ |
| N2 reviewed work | Claiming before it's accepted is refused. Accepting moves nothing. Bob then claims 250 | ✅ |
| N3 refund | Refused before the deadline. After it, **Bob** sends the refund and **Alice** gets the 40; Bob's balance doesn't change | ✅ |
| N4 two refunds at once | One lands, and the node rejects the other (`1010`, custom error 104). The 40 NIGHT of another open bounty stays in the contract | ✅ |
| N5 too little NIGHT | The wallet refuses with "Insufficient funds", and nothing is sent | ✅ |

Balances move by exactly the reward, because fees are paid in DUST. Each call took 23 to 50 seconds from
start to final, on a loaded laptop. The proving keys are 11 MB per circuit, and 0.4 MB for `refund`.
N3 and N4 ran as one test first, where the poster's own refund won the race, so N3 was split out and run
again ([log](run.log)). Five simulator tests cover the same paths and every guard.

## What it means for the design

- **It's all public.** The indexer shows the paid wallet's address and the amount next to the bounty.
  That's how NIGHT works, and nothing in the contract can hide it.
- **One balance for every bounty.** The contract doesn't keep bounties' NIGHT apart, so each bounty
  records its own reward and closes in the call that pays it. That's the rule to test hardest.
- **Refunds don't need the poster.** The refund address is saved when the bounty is posted, so anyone
  can send the refund, and lost browser keys don't lose the money.
- **No zero-value coin from the solver.** That was only there to hide a shielded payout.

## Running it

It runs inside a midnight-examples checkout, next to this repo's package (`examples/private-bounties`), on
its own ports. Start the proof server first with `npm run proof:up` in the package. Then, in `example/`:

```
compact compile +0.37.0 contract/night_bounty.compact contract/managed/night_bounty
npx vitest run --root . --config ./vitest.config.ts sim
docker compose up -d --wait
NODE_OPTIONS=--experimental-vm-modules npx vitest run --root . --config ./vitest.config.ts night_bounty.test
docker compose down
```
