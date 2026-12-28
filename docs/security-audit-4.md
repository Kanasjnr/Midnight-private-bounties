# Security audit, round 4: rewards in NIGHT

**Date:** 2026-12-28. **Scope:** the four contracts in `contract/` after they moved from a shielded token to NIGHT, their
modules, `deploy.ts`, `retry.ts`, and the app and UI code that chooses where money goes.

**Method:** one adversarial review. Findings marked *ran* were reproduced in memory against the compiled contracts and
`ledger-v9` 1.0.2, without proofs or signatures. **None was tried on a live network.**

## Summary

| ID | Severity | Finding | Status |
|---|---|---|---|
| H1 | High | A poster can stop a pending answer from landing, copy it, and claim their own reward | The fix wasn't enough. Fixed again after the [fifth audit](security-audit-5.md) |
| M1 | Medium | The app joined boards where silence never pays | Fixed in the app |
| L1 | Low | The refund wallet was shown as "Poster", which anyone can set to someone else's address | Fixed |
| L2 | Low | Retrying a post that had landed could lock a second reward | Fixed |
| L3 | Low | Two privacy claims in ARCHITECTURE.md were no longer true with NIGHT | Fixed |
| L4 | Low | The relay warning didn't say a relay can connect an IP address to a wallet | Fixed for posters |
| L5 | Low | A board nobody can upgrade could strand rewards if a later ledger stopped accepting its keys | Documented |

**No way was found to steal NIGHT:** to pay one bounty from another's reward, pay twice, or send a payout or refund
elsewhere. H1 and M1 were there before the move to NIGHT.

## H1: stopping a pending answer (*ran*, except winning the race on a network)

- **The flaw:** a transaction may cost at most 20% more than when it was made. On a small board, a few new entries push a
  pending `submit` over that, and it's refused. The poster can already read the answer in it. They add entries, commit to
  the answer, wait out the commit delay, and take the reward back. The third audit's fix (commit first) assumed the
  solver's submission lands within the delay.
- **How much it takes:** 4 commits or 1 post on a board with one bounty. On larger boards it's less predictable: often 1
  or 2 posts, sometimes more than 16.
- **Made worse by:** Midnight.js waits forever for a transaction that was dropped, so the solver might never notice.
- **Fix:**
  - the app sends a submission again when it's refused, fails in a block or isn't seen for three minutes, unless the
    bounty was settled meanwhile;
  - new boards use a commit delay of 10 minutes instead of 2, which leaves time for that, and the app refuses a board
    with less;
  - reviewed work's `submit` and `collect` are sent again too, and a contributor is warned in the last 10 minutes.
- **Not enough:** the fifth audit stopped every resend the same way, because each had the same tight limit. The app now
  raises the limit itself; see [round 5](security-audit-5.md).
- **Test:** `bounty_preimage.sim.test.ts` stops a pending submit this way, then lands it before the poster's copy is usable. It assumed the resend wouldn't be stopped too.

## M1: silence that never pays (*ran*)

`bounty_reviewed_work` accepts a `collectWindow` of one second. On such a board a poster who never reviews keeps the work,
and the contributor has a second to claim. The app now refuses a board with less than 7 days, or with a `slack` other than
its own. The contract still accepts these values, so another client has to make the same check.

## What held

- A post fails unless its transaction really brings the full reward in.
- A refund is refused if its payment is redirected, short or missing, and two refunds in one transaction need two payments.
- The ledger refuses a deploy that claims a balance it doesn't have.
- `submit`/`refund` and `collect`/`refund` never overlap in time.
- The payout address is part of the proof, so nobody can change it on a pending transaction.
