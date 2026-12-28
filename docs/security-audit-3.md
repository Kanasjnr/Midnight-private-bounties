# Security audit, round 3: contracts and app

**Date:** 2026-12-27. **Scope:** all of `contract/`, and the app and UI code that decides what a
user signs, joins or reads. This round follows the move to Compact 0.37.0 and Midnight.js 6, the
locked deploys and the private refunds.

**Method:** two adversarial reviews, one of the contracts and one of the app. Each finding marked
*ran* was reproduced against the compiled contracts or the app's code, in memory. **None was tried on
a live network.** Regression tests cover the fixes unless noted below.

## Summary

| ID | Severity | Finding | Status |
|---|---|---|---|
| H1 | High | A poster can take the answer from a pending submission and claim their own reward | Fixed |
| H2 | High | A rigged board can accept rewards and never pay them out | Fixed |
| H3 | High | A rigged board can advertise rewards it doesn't hold | Fixed |
| M1 | Medium | Review and appeal windows no longer than `slack` can be cut to nothing | Fixed |
| M2 | Medium | A poster can read delivered work, then release the claim before the delivery lands | Fixed |
| M3 | Medium | A stranger can take over the poster's chat with the assigned contributor | Fixed |
| M4 | Medium | A chat message can be replayed as if the other person wrote it | Fixed |
| M5 | Medium | Chat relays can link a poster's bounties to each other and to an IP address | Accepted for now: the app warns before posting |
| L1 | Low | Copying a pending post's reward coin blocks that post | Documented |
| L2 | Low | Deadlines have no upper limit, so a units mistake can lock a reward for good | Fixed |
| L3 | Low | `approve` still works after the review window, where it can only disturb a pending `collect` | Fixed |
| L4 | Low | Opening a board saved its address even when the join checks refused it | Fixed, no test |
| L5 | Low | Several invisible characters got through the text cleaning, and record type names weren't cleaned | Fixed |
| L6 | Low | Relays could send events of any size | Fixed, no test |
| L7 | Low | Every token was labelled the same, even when a contract pays in another one | Fixed, no test |

Neither review found a way to steal or double-pay a reward through `refund` or `collect`.

## High

**H1: the poster reads a pending submission** (`submit` in `bounty_preimage` and `bounty_factor`; *ran*, except the race itself).
- **The flaw:** the answer is encrypted to the poster, so the poster can decrypt it from the
  solver's transaction before it lands. They can then submit the same answer and collect their own
  reward. Our threat model said there was nothing to copy.
- **Impact:** the solver gives up the answer and isn't paid. The poster has to prove and land their own
  transaction first, which is hard for most, and realistic for a block producer or on a slow network.
- **Fix:** solving takes two transactions. `commit` stores a digest of the answer, bound to the bounty
  and the solver's secret key, with the time it becomes usable: at least `commitDelay` ahead. `submit`
  needs that entry, and block time past it. A poster who reads the answer from the submission is a full
  delay behind.
  - The solver names a future time, so there's nothing to backdate, and the time is part of the entry,
    so copying a digest with another time changes nothing.
  - The app deploys with a delay of 120 seconds, and refuses to join a board with a shorter one.
- **Not affected:** `bounty_signed_record`. The issuer's signature is never disclosed, so a poster who
  reads the record still can't submit it.
- **What's left:** a submission that takes longer than the delay to land is exposed again. One that lands
  after the deadline is rejected with the answer already readable, so the app won't start one with less
  than five minutes left. A poster who
  already knows the answer can always claim it, as before.

**H2: a board that never pays out** (`contract/deploy.ts`; *ran*).
- **The flaw:** a deployer writes the whole starting state and can skip the constructor. A setting stored
  in another shape decodes to the same number in the app, but every proof that reads it fails. With
  `collectWindow` stored that way, posting, claiming and delivering work, and then nobody can collect or
  refund.
- **Fix:** before joining, `assertSafeBoard` reads the state the board was deployed with, runs the
  template's constructor again with the settings it shows, and requires the two to match byte for byte.
  That also repeats every limit the constructor sets.

**H3: a board that advertises rewards it doesn't hold** (same place; *ran*).
- **The flaw:** the starting state could already contain bounties. One advertised 1,000,000 with 1 in
  escrow: the solver was paid 1, and the poster got the answer.
- **Fix:** the same check. A real board starts empty.

## Medium

**M1: windows shorter than `slack`** (`bounty_reviewed_work`; *ran*). Whoever sets a window's end can cut
up to `slack` from it, to leave time for the call to land. A review or appeal window no longer than that
could be cut to nothing. **Fix:** every window must be at least twice `slack`, and `slack` at most a day.

**M2: releasing a claim after reading the work** (`release`; *ran*). The poster could read a pending
delivery and release the claim before it landed, which also avoided the arbiter. **Fix:** `release` is now
notice. The contributor keeps at least `slack` to deliver, and then anyone can `reopen` the work.
The notice has its own ledger entry: the first version of this fix changed the work's record, which a
pending `submit` was proved against, so it would still have been rejected. A review caught it, and a
test now replays a proved `submit` after a `release`.

**M3: chat takeover** (`app/src/components/chat.tsx`; *ran*). The assigned contributor's pseudonym is
public, and the latest application under a pseudonym replaced the earlier one. A stranger could apply
under it and receive the poster's messages. **Fix:** applications with different contact keys stay
separate, and assigning someone remembers their key. If two people write as the contributor and the
browser has no key to go by, it says so. The key is stored with the pseudonym it
belongs to, so it says nothing about a later contributor. The notification bell follows the same rule.

**M4: replayed messages** (`app/src/midnight/chat.ts`; *ran*). Both sides encrypt with one shared key, and
the author came only from the relay event's signature. Anyone could sign a copy of a message with a new
key, and it showed as the other person's. **Fix:** the author's key is part of what the encryption
authenticates. Messages sent before this change no longer open.

**M5: relays can link a poster's bounties** (`app/src/lib/relays.ts`; reasoned, not run). The app follows
the inbox of every piece of work a browser posted, over one connection to each relay. Inbox tags can be
computed from public state, so a relay can tell those bounties share a poster, and sees an IP address.
Applicants show their IP address when they apply. `ARCHITECTURE.md` said relays couldn't learn this; it
now says they can, and the app says so before you post reviewed work.

Separate connections wouldn't fix it: a relay still sees one IP address follow each inbox. Nor would
following every inbox on the board, on its own: a relay could apply to a bounty and see which address opens
that chat. Moving chat into the public inboxes would hide who reads, but it would show everyone how much
each bounty's parties talk, and let anyone flood a conversation. Hiding the address itself needs Tor or a
VPN on the user's side.

## Low

- **L1: copying a pending post's coin** (*ran* at coin level; the full attack is reasoned). A pending
  `postBounty` shows the reward coin's nonce, color and value. Someone can lock an identical coin first,
  and the ledger then refuses the original as a duplicate. The poster loses time, not the reward, and the
  attacker locks an equal reward each time. Posting again uses a new coin and a new salt.
- **L2: far deadlines** (*ran*). A deadline in milliseconds was accepted, with no refund until then. It
  must now be within two years of the post time.
- **L3: late approval.** `approve` now stops when the review window ends. The contributor can already
  collect by then.
- **L4: refused boards.** The app now saves an address, and switches the board's other contracts, only
  after the join checks pass.
- **L5: hidden characters** (*ran*). The app removes everything Unicode marks as invisible by default, and doesn't
  show a record type name that contains any, because cleaned up it could pass for another type.
- **L6: event size.** Relay events over 32 KB are ignored.
- **L7: another token.** The app warns when a contract pays in a token that isn't the board's.
