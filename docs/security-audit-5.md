# Security audit, round 5: the fourth audit's fixes

**Date:** 2026-12-28. **Scope:** the four contracts in `contract/`, their modules and TypeScript, and the app code changed
after [round 4](security-audit-4.md). The aim was to break those fixes.

**Method:** one adversarial review, then separate checks of its High finding: the attacks rerun in memory, the limit rules
read in `midnight-ledger` at `ledger-9.1.0.2`, and the fix tried with real proofs on a local devnet.

## Summary

| ID | Severity | Finding | Status |
|---|---|---|---|
| H1 | High | A poster can stop every resend of an answer, not only the first try, then keep it without paying | Fixed in the app; the contracts are unchanged |
| M1 | Medium | One failed indexer read switches the resend off | Fixed |
| L1 | Low | Saying no in the wallet at the last step brings the request up again | Fixed |
| L2 | Low | A solver whose first try landed late can be told they failed | Fixed |
| L3 | Low | Pressing Post again after a timeout can lock a second reward | Fixed |
| L4 | Low | The developer page waits forever for a dropped transaction | Fixed |
| L5 | Low | Boards from before round 4 can't be opened for a refund or to read an answer | Fixed |
| L6 | Low | Browsing without a wallet skips the board checks | Fixed |
| L7 | Low | A solver isn't told that a resend is happening | Fixed |
| L8 | Low | A deploy that times out loses the new board's address | Fixed |
| L9 | Low | A damaged signed-record file crashes the circuit with an unreadable error | Fixed |

**No way was found to steal NIGHT** or be paid twice, and no contract change was needed.

## H1: stopping every resend

- **The flaw:** round 4 sent a refused answer again, but each try carried the same tight limit: its cost when made, plus
  20%. The poster stops the next one the same way.
- **Verified answers (in memory):** 4 posts of 10 NIGHT stopped all three tries. The poster then submitted the answer they
  had read, and got the reward back. The posts are refundable.
- **Near a deadline (in memory):** the app started a submission with five minutes left. One stopped try ran that out, and
  the poster refunded, having read the answer. This also works on signed records.
- **Reviewed work (in memory):** the poster gives notice, stops the submission until it runs out, and reopens the work with
  the link already read. It worked in 20 of 20 trials, with 1 to 3 posts for each try.
- **Fix (`contract/room.ts`):** the limit is a field the sender picks before proving, so `commit`, `submit` and `collect`
  now declare twice the time and 3,000 more bytes, and 8,000 more on a resend. A submission also needs ten minutes before
  the deadline, is sent up to six times, and isn't sent again once the bounty is closed.
- **Why those numbers:** 60 random later entries took a submission to at most 1.44 times the default read limit, 1.14 times
  the compute limit and 1,934 more bytes. Entries whose IDs were searched for, to land next to the target, reached 1,629
  more bytes after six steps; each step takes 16 times the searching of the one before.
- **Cost:** the fee follows the declared limit. On a local devnet a submission paid 0.26 DUST with the usual limit, 1.05
  with this one, and 2.27 with the resend's. On Preprod the first tries cost 2.2 to 2.7.
- **What's left:** the contract can't set the limit, so another client has to do this itself. A poster who has searched
  for IDs well in advance might still stop a first try, but the resend leaves more room than that search is likely to fill.
- **Tests:** `room.sim.test.ts` adds 30 entries against each call in all four contracts: the usual limit fails and this one
  never does. D7 in `bounty_preimage.test.ts` does it for `submit` on a network with real proofs, and passed on a local devnet.
  It passed on Preview too. `commit` and `collect` with the raised limit landed on Preprod, sent from the app with 1AM.

## M1 and the Lows

- **M1:** a refusal was only recognized on an error's `cause`, but Midnight.js can put it in `errors` when it can't reach
  the indexer. An unreadable board now counts as unknown, and the answer is sent again.
- **L2:** the app remembers what it sent. If an earlier try turns out to have landed, that's the result it shows.
- **L3:** a draft keeps one ID for every try, and the contract takes an ID once.
- **L5:** such a board opens again, but the app neither posts nor solves on it.

## Not done

- **An encryption scalar of zero:** the contracts accept it. Only a modified client would send one, and it exposes only
  that solver's own answer. Rejecting it means new contracts, so it can wait for the next change to them.
- **A resend with 1AM:** it may go on counting a dropped transaction as pending. The usual calls worked with it on Preprod.
