# Private Bounties on Midnight: Architecture

**Status:** draft v0.13, 2026-12-28. Rewards are now paid in **NIGHT**, straight to the earner's wallet (sections 9
and 23). The first design, with shielded payouts, is kept in `private-payout/`. Section 22 reviews what still holds after the December
releases, and what to change before this becomes examples. Updated with the spike results (Q1 to Q12 are answered or
decided; Q6 needs repeating on the current version), the fixes from the first security audit
([report](docs/security-audit.md)), the second ([report](docs/security-audit-2.md)), the third ([report](docs/security-audit-3.md)), the fourth ([report](docs/security-audit-4.md)) and the fifth ([report](docs/security-audit-5.md)), a title and question for every bounty (section 7), and a
second mode, **reviewed work**, for bounties a person has to judge (section 5; spike Q13 passed in
memory). Anything still marked 🔬 is unproven. Code blocks
are **pseudocode, not Compact**. Midnight-specific facts were first checked against the Compact
standard library at `compactc-v0.31.1` and against
[midnight-examples](https://github.com/midnightntwrk/midnight-examples) at `cb250c9`.

---

## 1. Summary

Someone posts a **reward** and a **checker**. A solver proves, in zero knowledge, that their
answer passes the checker. In the **same transaction**, the contract:

- stores the answer **encrypted to the poster's key**;
- pays the reward, in **NIGHT**, straight to the solver's wallet.

Only the poster can read the answer, and the poster can't avoid paying, because payment and
delivery are one atomic step. If nobody solves the bounty by the deadline, the poster takes the
reward back. Payments in NIGHT are public: anyone can see the wallets and the amount. What stays
private is the answer.

Researchers call this **zero-knowledge contingent payment (ZKCP)**. It has been studied since 2016,
but nobody runs it in production. Midnight can do what earlier designs couldn't: verify the
checker, the key exchange and the encryption **inside one proof**, and settle in the same transaction.

Most real bounties are for work a person has to judge: build a tool, write a guide, host a
workshop. No circuit can check those, so a second mode, **reviewed work**, keeps what Midnight
adds (the reward locked up front, a private delivery, a payout nobody can block) and replaces the
proof of correctness with the poster's approval, a review clock and an optional arbiter
(section 5).

We're building it in the open during Build Club. Once it's built and thoroughly tested, its
building blocks get split into standalone examples.

## 2. The problem we fix

![Classic ZKCP reveals the key on-chain; on Midnight the solver encrypts to the poster inside the proof](docs/images/zkcp-vs-midnight.svg)

The key never goes on-chain. The solver encrypts **directly to the poster's public key** with a
Diffie-Hellman key exchange on the Jubjub curve, and the proof shows it was done correctly.

## 3. Goals and non-goals

**Goals**
- A working DApp (contract, API and UI) on a local network, then Preview and Preprod.
- It shows how Midnight's privacy features work **together**, not one at a time.
- Every building block is testable and splittable into its own example.
- Builders can follow along: tutorials and decisions are written as we go.

**Non-goals (v1)**
- Large files. Payloads are a few hundred bytes: answers, records and credentials.
- Arbitrary checkers. Every checker is a Compact circuit, so v1 ships three templates.
- Real-value payments. Rewards are NIGHT on the test networks, where it has no value.
- Hiding who gets paid. Payments in NIGHT are public; `private-payout/` keeps the version that hides them (section 9).
- Dispute resolution beyond reviewed work's optional arbiter, who can only overturn a
  rejection. Reputation.

## 4. Actors and system context

| Actor | Role |
|---|---|
| **Poster** (buyer) | Posts a bounty: checker template, parameters, reward and deadline. Reads the answer. |
| **Solver** (seller) | Finds an answer, proves it passes and gets paid. |
| **Observer** | Anyone reading the chain or the indexer. Sees the bounty, never the answer. |
| **Wallet** | Lace, 1AM or any wallet that implements the DApp Connector. Balances, signs and submits transactions, and pays DUST fees. |
| **Proof server** | Runs locally and generates the ZK proofs, so private inputs never leave the machine. |
| **Midnight node and indexer** | Run the network and serve live contract state to the UI. |

![System context: poster and solver machines, each with the app, a wallet and a local proof server, talking to the Midnight network](docs/images/system-context.svg)

## 5. Modes

| | **Open bounty** (v1, flagship) | **Reviewed work** (contract built, Q13) | **Private offer** (v2) |
|---|---|---|---|
| Who | One poster, any solver | One poster, one contributor at a time, an optional arbiter | One buyer, one seller who already has the data |
| Who decides it's done | The checker, inside the proof | The poster, or the arbiter on appeal | The checker, inside the proof |
| Order | Reward first, then answers compete | Reward first, then claim, deliver, review, collect | Seller lists with proof, buyer pays, seller claims |
| Reward or price | **Public**: it's advertised to attract solvers | **Public**, as in the open bounty | **Private**: committed, never in public state 🔬 |
| Key handling | Solver encrypts straight to the poster's key | Contributor encrypts the submission to the poster's key; no checker | Seller commits to key k at listing, then wraps k for the buyer at claim |
| Transactions for the solver or contributor | Two for `preimage` and `factor`: commit, then submit. One for `signed_record` | Three: claim (or apply), submit, collect | List + claim |
| Example use | "Factor N", "find the preimage", "a signed record with income ≥ X" | "Build a tool", "write a guide", "host a workshop" | Sell a verified fact to one lender |

v1 builds the open bounty. Reviewed work comes next: spike Q13 ran its contract in memory, and the template `bounty_reviewed_work` is built and passes its simulator and devnet tests. The private offer
reuses the same modules and adds a commitment to k and a hidden price (section 14).

### Reviewed work (spike Q13)

Nothing about the work is checked in a circuit; the poster approves it. What the contract adds
is that every promise is enforced: the reward is locked before anyone starts, the contributor
has an exclusive window to deliver, the poster has a fixed window to review, and silence pays
the contributor. Spike Q13 built the contract and ran it in memory
([results](spike/q13-reviewed-work/RESULTS.md)). What's still marked 🔬 needs a devnet run or a
decision.

```mermaid
stateDiagram-v2
  [*] --> OPEN: postWork (reward locked)
  OPEN --> ASSIGNED: claim (first to claim) or assign (poster picks an applicant)
  ASSIGNED --> ASSIGNED: release (first to claim), notice that lets anyone reopen sooner
  ASSIGNED --> OPEN: reopen, once the delivery window or the notice has passed
  ASSIGNED --> SUBMITTED: submit (encrypted to the poster)
  SUBMITTED --> APPROVED: approve
  SUBMITTED --> PAID: collect, once the review window has passed (silence pays)
  SUBMITTED --> REJECTED: reject, if there is an arbiter
  SUBMITTED --> OPEN: reject, if there is no arbiter
  REJECTED --> APPROVED: overturn (arbiter only)
  REJECTED --> OPEN: reopen, once the appeal window has passed
  APPROVED --> PAID: collect (NIGHT to the wallet the contributor names)
  OPEN --> REFUNDED: refund, after the final deadline
  PAID --> [*]
  REFUNDED --> [*]
```

`refund` also takes back an assignment that ran out, or a rejection past its appeal window.
Submitted or approved work is refundable only once the collect-by time has passed.

| Piece | Proposal |
|---|---|
| Contributor identity | A per-bounty pseudonym from the contributor's own secret, as for posters. It doesn't hide their wallet: claiming to the same wallet links the bounties it was paid for |
| Contributor profile | Off chain: a name and linked accounts. Each application chooses who sees it: the poster only (default, encrypted in the application), everyone once assigned, or nobody. GitHub is verified by a signed statement in a public gist, checked in the browser; other accounts show as unverified |
| Poster identity | Their wallet address, which is public, or a verified organization name, so contributors know who is paying. How the name is verified is open 🔬 |
| Applications | **Decided (2026-11-03): application codes, off chain.** In applicant mode, the app turns an applicant's per-bounty pseudonym, a short plan and an optional profile into a code encrypted to the poster's key for that bounty. The applicant sends it however they like (Discord, GitHub, email), and the poster pastes it into the app to read it and `assign`. The key is the template's pure `applicationKey`: the same key exchange as a submission, bound to the bounty and to "application", so it never equals a submission's key. The app derives an AES-GCM key from it. No contract circuit, no fees, no server; the cost is that applications aren't listed on the board. **Updated the same day (Q15):** the app now also sends the code to the bounty's inbox on the Nostr relays, so it appears on the poster's page without copying; pasting a code still works when relays are down. The applicant's key in the code is their per-bounty contact key (from their identity secret), so the code also opens the chat |
| Windows | Compact has no clock value, only comparisons with block time. Whoever sets a window end passes it as an argument, and the circuit checks it lies between `now + window − slack` and `now + window`: `blockTimeGte(end − window)` and `blockTimeLt(end − window + slack)`. The check has to be two-sided, because the poster sets deliver-by and appeal-by and the contributor sets review-by, and each could cut the other's window short. `slack` is fixed per deployment, at most a day, and must cover the time a call takes to land: up to 2.5 minutes in Q6. Whoever sets an end can cut up to `slack` from the window, so every window must be at least twice `slack` (third audit, M1). **On a devnet (2026-11-02)** the template's tests ran with 15 minutes and window ends a minute short of `now + window`, and every window check held against real block timestamps; calls took 24 to 67 s to land |
| Claims | `claim` (first to claim) and `assign` (the poster picks an applicant's pseudonym) set deliver-by. Claims close once a full delivery window no longer fits before the final deadline, which the post form should show. `reopen` is its own circuit: anyone can call it on an assignment or a rejection whose window has passed |
| Review clock | `submit` sets review-by. The poster can approve or reject until then, and neither works later. After it, `collect` works without an approval |
| Submission | A link, encrypted to the poster with the existing key exchange and keystream. The four field elements hold about 124 bytes, enough for a link; notes go in messages |
| Payout | `approve` moves no money. The contributor then calls `collect`, naming the wallet to pay, and the contract sends the reward there. A separate step, so the contributor chooses the wallet and it works the same when the poster never reviews. In `private-payout/` the contributor's fresh coin is merged first instead, which passed the Q2 leak checks on a devnet (2026-11-02) |
| Arbiter | Optional, named at post time, with the same id on every bounty because it's a known party. Its only power is to overturn a rejection within the appeal window. Without an arbiter, a rejection reopens the work at once, and the contributor can't appeal: the app says so before anyone takes the work on. A poster names an arbiter with a code the arbiter gives them (their id and a contact key). The key is kept on the last line of the public description, so the contributor can send the arbiter the delivered link, encrypted, and ask them to look. Nothing on chain proves that link is the one that was submitted |
| Locked rewards | Submitted work can't be refunded, so a contributor who submits and never collects leaves the reward locked for good. **Built:** each deployment sets a `collectWindow`. The contributor must collect before `until + collectWindow` (review-by, or appeal-by after an overturn), and after that the poster can `refund` submitted or approved work. The delivery, review and appeal windows are capped at a year. Since 2026-12-27 the constructor also requires `collectWindow` and `slack` to be above zero, with `collectWindow` at most a year and `slack` at most a day, so these times can't overflow (section 22, F2) |
| Squatting | In first-to-claim mode, one person can claim, let the window run out, and claim again, keeping a bounty blocked for one fee per window. **Decided (2026-11-01):** no claim deposit, so contributors never need tokens up front. Instead, applicant mode, where the poster picks, is the default, and first to claim is an option for small, well-defined tasks. In first-to-claim mode the poster can also `release` an assignment while nothing has been submitted. Since the third audit (M2) that is notice, not an instant release: it always leaves at least `slack`, after which anyone can `reopen` the work. The notice has its own ledger entry, so it can't invalidate a `submit` that was already proved. An instant release let a poster read a pending delivery and drop the claim before it landed. `release` is poster only, first-to-claim only, and only while the work is assigned |
| Messages | **Decided (2026-11-03): public Nostr relays (Q15).** Encrypted between the poster's and the contributor's per-bounty keys, signed with a Nostr key derived from each side's per-bounty key, and tagged with a thread ID derived from their shared key. The app writes to four or five relays and merges what comes back. No contract change, no fees, no server. Relays see the IP, timing and message count, and never the text. They can tell which bounties one browser follows, so they can link a poster's bounties to each other and to an IP address. Separate connections wouldn't change that, because the address is the same; the app warns before posting, and hiding it takes Tor or a VPN (third audit, M5). Chosen over on-chain messages (a transaction each) and Waku (its JS SDK looks unmaintained) |
| Reminders | Worked out in the browser from the windows in public state, with no bot or server |

## 6. Component architecture

![Component architecture: React app, BountyAPI and midnight-js providers, the wallet, proof server, node, indexer and contracts](docs/images/components.svg)

This follows the same wiring as the zk-loan example UI: `FetchZkConfigProvider`,
`httpClientProofProvider` and `indexerPublicDataProvider`, with the wallet's `getConfiguration()`
supplying the endpoints.
**One difference:** zk-loan keeps private state **in memory**. We can't, because the poster's
decryption key has to survive a reload, so we need a persistent, encrypted browser store (Q8).
The UI template's store does that: midnight-js's LevelDB provider on IndexedDB, encrypted under a
passphrase, one store per wallet account.

### Repository layout

It mirrors a midnight-examples example, so pieces can move there later, and it runs inside a
midnight-examples checkout (as `examples/private-bounties`) for its simulator package, wallets and
devnet. Module file names use underscores because a module's name must be an identifier.

```
private-bounties/
├── contract/
│   ├── night_escrow.compact      module: take, pay (rewards held in NIGHT)
│   ├── deadline.compact          module: assertOpen, assertExpired
│   ├── ecdh.compact              module: publicKey, sharedKey
│   ├── stream_cipher.compact     module: keystream, encrypt4, decrypt4
│   ├── pseudonym.compact         module: derive
│   ├── commitment.compact        module: digest, assertAhead
│   ├── bounty_preimage.compact   template contract (built)
│   ├── bounty_factor.compact     template contract (built)
│   ├── bounty_signed_record.compact  template contract (built)
│   ├── bounty_reviewed_work.compact  template contract (built): reviewed work, section 5
│   ├── schnorr.compact           module from zk-loan: in-circuit Schnorr verification
│   ├── witnesses.ts              one generic set of witnesses for every template
│   ├── deploy.ts                 deploys a board nobody can change, and checks one before joining
│   ├── signing.ts                off-chain Schnorr signing, for issuers of signed records
│   └── index.ts
├── private-payout/  the same contracts with shielded rewards and unlinkable payouts, plus their tests
├── src/          API layer, providers, simulator and integration tests
├── ui/           plain browser page, generated from midnight-examples templates/ui
├── app/          the product frontend (Midnight design), reusing ui/'s wallet, providers and api file
├── spike/        week-1 measurements
├── docs/         this file, decisions, threat model
├── tutorials/    written as we build
└── compose.yml   local network: node, indexer, proof server
```

## 7. Contract design

### Module structure

Each checker template is its own contract, because a contract's circuits are fixed at deploy
time. One template contract hosts **many** bounties, each with its own public parameters. The
shared logic lives in modules imported with `import "<file>" prefix X_;`, which is how zk-loan
pulls in its Schnorr module.

![Contract modules: three template contracts importing shared night_escrow, deadline, ECDH, stream-cipher and pseudonym modules, and preimage and factor importing commitment](docs/images/contract-modules.svg)

Ledger 9 has cross-contract calls, but this design doesn't need them. Rewards are NIGHT, which any contract can
hold and pay.

### Ledger state (pseudocode)

```
bounties:   Map<BountyId, {
              poster:   Bytes<32>       // per-bounty pseudonym, not the wallet
              posterPk: JubjubPoint     // poster's encryption key, b·G
              reward:   Uint<128>       // in STAR, 10^6 to a NIGHT
              refundTo: UserAddress     // the poster's wallet, the only place a refund can go
              params:   CheckerParams   // template-specific, public
              deadline: Uint<64>        // block time, seconds since the Unix epoch (Q7)
              status:   OPEN | SOLVED | REFUNDED }>
deliveries: Map<BountyId, { E: JubjubPoint, c: Vector<N, Field> }>
commitments: Set<{ digest: Field, usableAt: Uint<64> }>  // preimage and factor: answers committed to
listings:   Map<BountyId, { title: Opaque<"string">, details: Opaque<"string">,
                            postedAt: Uint<64> }>
minReward:   sealed Uint<128>                          // smallest reward, set at deploy
minWindow:   sealed Uint<64>                           // shortest time a bounty stays open, set at deploy
commitDelay: sealed Uint<64>                           // preimage and factor: how long a commitment must age
// BountyId = persistentHash("bounty:id", salt, sk): derived in postBounty from a secret salt and
// the poster's identity secret, so nobody else can post under it
```

A bounty's title and question (`details`) live in `listings`, apart from `bounties`. `postBounty`
writes them once. `submit` and `refund` rewrite the bounty record to change its status, and
would carry the text along each time if it lived there. No circuit checks the text: a circuit
can't read an `Opaque` string's length. The ledger caps any one cell at 32,768 bytes, which
bounds a listing. The UI caps the title at 80 characters and the question at 1,000, because every
character is public and paid for in the transaction.

Listings are permanent, so each deployment sets a **minimum reward** and a **minimum open
window**. `postBounty` checks the reward is at least `minReward`, and the deadline at least
`minWindow` after the post time. A spam post then locks capital for the window, not only fees
(second audit, L1). The UI deploys with a minimum of 10 NIGHT and 30 minutes. A deadline can be at most two
years away, so a units mistake can't lock a reward for good (third audit, L2).

**Commit, wait, submit.** A pending submission is encrypted to the poster, so the poster can read it
before it lands and could submit the same answer first (third audit, H1). In `preimage` and `factor` a
solver therefore commits to the answer first. The digest covers the answer, the bounty and the solver's
secret key, so it shows neither the answer nor the bounty. The solver names the time it becomes usable, at
least `commitDelay` ahead, and `submit` checks the entry and that block time has passed it. A poster who
learns the answer from the submission is a full delay behind. The delay has to be longer than a submission
takes to land, with room to send it again. The app uses 10 minutes, and neither posts nor solves on a board with
less, though it still opens one for a refund. It allows five more minutes for the commitment itself to land, so a
solve takes about 15 minutes, and it won't start a submission with less than ten minutes left. `signed_record` doesn't need it: the
issuer's signature is never disclosed, so a copied record can't be submitted.

**Room in the cost limit.** A transaction declares the most it may cost, by default its cost when it was made plus 20%,
and is refused above that. On a small board a few new entries are enough, so a poster could read a pending answer and
then stop it, and every resend, from landing (fourth and fifth audits, H1). The app therefore raises the limit of
`commit`, `submit` and `collect` before proving (`contract/room.ts`): twice the time and 3,000 more bytes, then 8,000 on a
resend. The fee follows the declared limit, not the real cost, which is why the first try asks for less: a submission paid
0.26 DUST by default, 1.05 with this room and 2.27 with a resend's. This is the
client's job: the contract can't set it, so any other client has to do the same.

The bounty record keeps the **reward** and the listing the **post time**, so the board can show what a solved
or refunded bounty paid, and when it was posted, from current state alone (Q14). The post time is
passed by the poster and checked against block time with `Deadline_assertRecent`: it must lie
between 15 minutes before the block time and the block time, which leaves room for proving,
approval and landing (Q6 took up to 2.5 minutes). The UI passes its clock minus a minute, so a
block clock running slightly behind can't reject it, rounded down to 5 minutes, so a device whose
clock is off doesn't leave the same offset on every bounty it posts (second audit, L2).

In `bounty_preimage` the checker's parameter is `target: Field`; `bounty_factor` stores its N in
the same slot. `bounty_signed_record` replaces it with `issuerPk: JubjubPoint`, `field: Uint<8>`
and `threshold: Uint<64>`. In every template the payload is four field elements
(`Vector<4, Field>`, about 124 bytes).

### Circuits

| Circuit | Caller | What the proof shows | Public effects |
|---|---|---|---|
| `postBounty` | Poster | The bounty ID comes from a secret salt and the poster's identity secret; the poster pseudonym comes from that secret and the ID; the reward is at least `minReward` and the deadline at least `minWindow` after the post time; the deadline is still ahead; the poster's key (and in signed-record, the issuer's) is on the curve, in the prime-order subgroup and not the identity; the post time is within 15 minutes before the block time | The reward, in NIGHT, into the contract. Bounty record with the reward and refund wallet, and a listing: title, question, post time |
| `commit` (preimage, factor) | Solver | The commitment becomes usable at least `commitDelay` from now | One entry: a digest and a time. Not which bounty it's for |
| `submit` | Solver | In preimage and factor, the answer was committed to and the commitment is old enough. Checker passes, ECDH is correct, c encrypts the answer, before the deadline | `E`, `c`, status `SOLVED`, and the reward in NIGHT to the wallet the solver named |
| `refund` | Anyone | Deadline passed; still `OPEN` | Status `REFUNDED`, and the reward in NIGHT to `refundTo` |
| `answerHash`, `checkAnswer` (pure) | Browser | No proof: runs in JS | None: builds a bounty's target, and pre-checks an answer before paying for a proof |
| `posterPublicKey`, `decrypt` (pure) | Browser | No proof: runs in JS | None: the poster's key and decryption, with the exact circuit math |

`refund` checks no secret, so a poster who lost their keys still gets the reward back. It needs a sender because a
contract can't act by itself.

Three secrets stay separate, as shielded-chips' lessons advise:
- the poster's identity secret `sk` (pseudonym, in-circuit);
- the poster's encryption key `b`, off-chain only. A new one is derived for every bounty from a
  32-byte seed (`keys.ts`), so bounties can't be linked through `b·G`. The seed can live in the
  private state, so one backup covers every bounty;
- the solver's ephemeral scalar `e`, which a witness draws fresh for every submission and which
  is never stored.

Exporting pure circuits for off-chain use is the zk-loan pattern: `schnorrChallenge` lets
TypeScript compute exactly what the circuit computes.

### Measured cost

Measured with the shielded escrow, which set the size of every circuit that moves money. The NIGHT circuits' sizes
are in the rows marked NIGHT.

| Part | k | Proving or transaction time | Source |
|---|---|---|---|
| Checker + key exchange + encryption (4 or 8 elements) | 11 | 0.4 s to prove (idle runner); 1.9 to 2.7 s (loaded laptop) | [Q1](spike/q1-proof-size/RESULTS.md) |
| Same core with a SHA-256 checker | 14 | 2.6 s (idle runner); 5.6 s (loaded laptop) | [Q1](spike/q1-proof-size/RESULTS.md) |
| Escrow `submit` (merge + payout) | 16 | about 100 s to 134 s per transaction, end to end | [Q2](spike/q2-escrow/RESULTS.md) |
| `postBounty`, `refund` | 15 | about 40 s to 67 s per transaction, end to end | [Q2](spike/q2-escrow/RESULTS.md) |
| **Full `submit`**: checker + key exchange + encryption + escrow | **16** | **about 11 s to prove (idle runner)**; 43 s (loaded laptop) | [Q11](spike/q11-full-submit/RESULTS.md) |
| Reviewed work `collect` (merge and payout) | 16 | 59 to 67 s per transaction, end to end, on a devnet runner; the same size as the preimage `submit`. Prover key 19.5 MB | [Q13](spike/q13-reviewed-work/RESULTS.md); the template, compiled with keys on 0.31.1, 2026-11-02 |
| Reviewed work `postWork`, `refund` | 15 | `postWork` 36 to 43 s per transaction, end to end. Prover keys 11.0 and 10.0 MB: the template's listing, minimums and derived ID cost the same as in the other templates | Same |
| Reviewed work `submit`, `claim`, `assign`, `release`, `approve`, `reject`, `overturn` | 13 | 24 to 30 s per transaction, end to end; the pseudonym's SHA-256 sets the size. Prover keys 2.8 to 3.1 MB | Same, and the devnet test, 2026-11-02 |
| Reviewed work `reopen` | 9 | Not measured. Prover key 0.15 MB | Same |
| Title and question on `postBounty` | 15, unchanged | The prover key grew by 85 bytes (11,017,896 to 11,017,981). The text's length doesn't change the circuit; it only adds to the transaction | `bounty_preimage`, compiled with keys on 0.31.1, 2026-10-31 |
| With NIGHT rewards: `postBounty`, `postWork` | | 28 to 60 s per transaction, end to end (113 s once, just after the start). Prover key 24.6 MB on 0.37.0 | Compiled with keys, and run on a local devnet on a loaded laptop, 2026-12-28 |
| With NIGHT rewards: `submit` | | 23 to 29 s in preimage, 31 to 36 s in reviewed work. Prover keys 2.1 MB in preimage and factor, 4.2 MB in signed-record, 12.3 MB in reviewed work. The shielded `submit` was 98.6 MB on Ledger 9 | Same |
| With NIGHT rewards: `commit`, `refund`, `reopen` / `claim`, `approve`, `collect` and the rest | | `commit` 23 to 29 s, `refund` 41 s, `reopen` 30 s / 24 to 36 s. Prover keys 0.4 to 0.5 MB / 12.3 MB | Same |
| Reward and post time in the listing | 15, unchanged | The prover key grew by another 291 bytes, to 11,018,272; `refund` and `submit` are unchanged | `bounty_preimage`, compiled with keys on 0.31.1, 2026-11-01 |
| Second-audit fixes: the ID derived in the circuit, the minimum reward and window | 15, unchanged | `postBounty`'s prover key grew by about 7 KB (11,018,272 to 11,025,538 in preimage), one more `persistentHash`. `submit` and `refund` are unchanged in all three templates | All three templates, compiled with keys on 0.31.1, 2026-11-01 |

The rows above were measured on Ledger 8. On compiler 0.37.0 (preimage, 2026-12-27) the prover keys are
49.3 MB for `postBounty` and 98.6 MB each for `submit` and `refund`: merging a fresh coin into the refund
makes it as large as `submit`. `commit`, added the same day, is 0.45 MB, and `submit` didn't grow. None of their
proving times are measured yet.

**Coin handling, not cryptography, sets the cost.** Every coin operation hashes commitments and
nullifiers with SHA-256 inside the standard library. The full `submit` (checker, key exchange,
encryption and escrow) is k = 16, the same as the escrow alone, so the cryptography is almost free
on top of it (Q11). The UI shows proving progress; expect around 11 s on an ordinary 4-core
machine, longer on a busy laptop. "Idle runner" times come from the `Spike benchmarks` workflow on
a GitHub `ubuntu-latest` runner; the others were measured on a heavily loaded
Intel i5 laptop, and "end to end" includes proving, wallet balancing and landing on chain.

## 8. Cryptography

### Key exchange and verifiable encryption (inside `submit`)

![Inside submit: checker, ECDH with the poster key, keystream encryption, and what is disclosed](docs/images/submit-crypto.svg)

The poster decrypts off-chain: `S = b·E` (same point, because `b·(e·G) = e·(b·G)`), then
`k = transientHash(S, bountyId)`, then `m[i] = c[i] − transientHash(k, i)`.

Notes for implementation:
- **Scalars must be below the Jubjub order.** `e` comes from a 248-bit witness, so it is always in
  range. zk-loan's Schnorr module has the same constraint and reduces hash outputs to 248 bits.
- **`JubjubPoint` is opaque.** Compare points coordinate-wise with `jubjubPointX`/`jubjubPointY`,
  because `==` compiles to JS reference equality (a note in zk-loan's `schnorr.compact`).
- **Field addition, not XOR.** It is native and cheap in-circuit. Each `m[i]` must fit in a Field,
  so we pack about 31 bytes per element.
- **A keystream must never repeat.** Fresh `e` per submission and the bounty ID plus the index in
  the hash input give domain separation. The ID enters as a field element, which keeps 248 of its
  256 bits; that is harmless because the key also depends on the fresh `e`.
- **Keep the plaintext, and pin the runtime.** Decryption runs `transientHash` from the installed
  `@midnight-ntwrk/compact-runtime` package, not from the compiled contract, and the ledger allows
  that hash to change at a hard fork. So the poster's app decrypts as soon as a bounty is solved
  and keeps the plaintext in private state, and the app pins its exact runtime version. (An
  earlier draft claimed the compiled contract pins the hash; the audit showed it doesn't.)

### Private offer (v2): wrapping a committed key

In v2 the seller encrypts under their own key `k` at listing time, before any buyer exists, and
commits to `k`. At claim time they prove `kWrapped = k + transientHash(ECDH(e, buyerPk))` for the
committed `k`. Same building blocks, one extra commitment.

## 9. Escrow and payout

**Rewards are NIGHT, held in one balance.** `postBounty` calls `receiveUnshielded` for the reward, and the poster's
wallet adds that much NIGHT when it balances the transaction. `submit`, `collect` and `refund` call `sendUnshielded`.
Three rules keep the shared balance safe:

- each bounty records its own `reward`, and a payout is always exactly that amount;
- a bounty closes (`SOLVED`, `PAID` or `REFUNDED`) in the call that pays it, so it can't be paid twice;
- a refund goes only to the `refundTo` saved at post time, whoever sends it.

A simulator test posts several bounties, closes them in a mixed order, and checks that what the contract took equals what
it paid plus what open bounties are owed.

**Where the money goes is part of the proof.** The solver or contributor names a wallet as a circuit argument, so
nobody can change it on a pending transaction.

**Racing solvers:** both transactions can be valid when made. The first to land closes the bounty, and the second then
fails its `OPEN` check. A solver pays in nothing, so there is nothing to lose but the fee.

**What this gives up.** NIGHT is unshielded, so the poster's wallet, the paid wallet and the amount are public (section
14). That is the price of paying with what people already hold, in one step. The version below hides them.

### The private-payout variant

`private-payout/` keeps the first design: rewards in a shielded token, with payouts nobody can link to a wallet. The app
doesn't use it. Its simulator tests run in CI; its network tests last passed on Preview on 2026-12-28, at `115d387`.
The rest of this section describes it, and it builds directly on what shielded-chips already does.

**What the stdlib does (0.31.1):** `sendShielded` and `mergeCoin` derive the new coin's nonce
deterministically from the **first** input coin's nonce. A coin commitment is a hash of
`(nonce, color, value, recipient)`. So if a coin's nonce is public, anyone can compute the payout
coin's nonce and **test a guessed wallet key** against the commitment.

**What shielded-chips does:** a player's escrowed coin is stored only as a
`persistentCommit([nonce, color, value], salt)` and replayed from private state through a witness
at claim time. Its own comment notes the cost: *only the player can reopen the escrow commitment.*

**Our problem:** in an open bounty the **solver** claims a coin the **poster** escrowed. The
solver can't reopen the poster's commitment. So in v1 the escrow coin is stored publicly
(`insertCoin`, as with shielded-chips' `houseCoins`), which is fine because the reward is
advertised anyway. That makes the escrow nonce public, though, so a direct payout would be
linkable.

**The escrow coin must be a fresh coin.** The coin passed to `receiveShielded` describes a new
coin the transaction creates for the contract; the wallet pays for it from its own coins and keeps
the change under new nonces. So the app always builds it with a random nonce, never a wallet coin's
nonce, and the public escrow nonce then points at nobody (shielded-chips `LESSONS.md` §11).

**The fix for the payout (reusing shielded-chips' `claimWinnings` trick):** the solver brings a
fresh coin of their own, with a nonce only they know, and the contract merges **the solver's coin
first**. The payout's nonce then derives from that secret nonce.

![Payout privacy: merging the solver's own fresh coin first makes the payout nonce unguessable](docs/images/payout-privacy.svg)

**Q3, verified on a local devnet:** the solver's coin can be received in the same transaction as
the merge (we build its `QualifiedShieldedCoinInfo` with `mt_index` 0 and pass it first, rather than
using `mergeCoinImmediate`, which puts the stored coin first). So `submit` is a single
transaction, and the solver gets the reward plus their coin back in one payout.

**Q2, verified on a local devnet** with the two-step version: the escrow coin is public as
designed, while the solver's coin nonce, the payout nonce, both wallets' coin keys and the solver's
secret never appear in public state, and the payout nonce differs from the escrow nonce
([results](spike/q2-escrow/RESULTS.md)). **Q3b, verified:** the same checks pass for the
one-transaction payout.

**Racing solvers (Q5, verified):** two solvers submitting at once both spend the same escrow coin.
The first transaction lands; the node rejects the second as a whole (`TransactionInvalid(Zswap)`),
so the losing solver's coin never leaves their wallet. The escrow coin works as the lock.

**Refunds:** since 2026-12-27 the poster brings a fresh coin too, merged first, so a refund's nonce can't
be worked out from the public escrow coin. Earlier versions paid straight from the escrow, which linked
the refund to the poster's wallet for anyone who already suspected it. A simulator test covers this;
the leak checks of Q2 haven't been run on a refund on a network.

**v2 private offers:** the buyer escrows with a commitment only (the shielded-chips pattern, minus
the public value) and gives the opening to the one seller. The price never enters public
state. 🔬 Q2

## 10. Bounty lifecycle

![Bounty lifecycle: OPEN to SOLVED on a valid submit, or to REFUNDED after the deadline](docs/images/bounty-lifecycle.svg)

## 11. User flows

### Poster

```mermaid
flowchart TD
  A(["Open the app"]) --> B{"Wallet connected?"}
  B -->|no| B1["Connect a wallet"] --> C
  B -->|yes| C["Bounty board"]
  C --> D["Post a bounty"]
  D --> D1["Pick a checker template"]
  D1 --> D2["Enter a title, the question, parameters, reward, deadline"]
  D2 --> D3["Review screen:<br/>what goes public, what stays private"]
  D3 --> D4["Approve in wallet"]
  D4 --> E["My bounties"]
  E --> F{"Status"}
  F -->|"SOLVED"| G["Decrypt in the browser"] --> H["Read the answer, re-check it, export"]
  F -->|"OPEN, before deadline"| I["Wait: live updates from the indexer"]
  F -->|"OPEN, after deadline"| J["Refund"] --> J1["Approve in wallet"]
```

### Solver

```mermaid
flowchart TD
  A(["Open the app"]) --> B["Bounty board"]
  B --> C["Bounty detail:<br/>title, question, checker, parameters, reward, deadline"]
  C --> D["Enter an answer"]
  D --> E{"Pure checker passes<br/>locally?"}
  E -->|no| D
  E -->|yes| F["Commit to the answer, approve in wallet"]
  F --> F1["Wait about 15 minutes"]
  F1 --> G["Submit: proof generated locally"]
  G --> H["Approve in wallet"]
  H --> I{"Result"}
  I -->|"accepted"| J["Paid: the reward is in your wallet"]
  I -->|"already solved or expired"| K["Failed: the transaction is rejected,<br/>and you only spent the fee"]
```

### Screens

The app (`app/`) has the board (both kinds, all four templates), a step-by-step setup, board settings, choosing the kind, posting
with every template, the bounty page for solver and poster, the reviewed-work page for every role
(apply with an application code, take on, submit, review, claim the reward, refund, overturn, reopen), My
bounties (your turn, waiting, finished), an issuer page that signs records into files, key backup and restore, read-only browsing with no wallet (on networks with a public indexer), a personal activity feed (Q14, with new applications and messages decrypted in the browser), and chat for reviewed work over Nostr relays (Q15), between the poster and a contributor, and between either of them and the arbiter.
Still to build: profiles beyond what an application carries ([app/README.md](app/README.md)).

| Screen | Data source | Midnight piece |
|---|---|---|
| Bounty board | Indexer subscription on the template contracts; the activity feed from `contract(address) { actions }` (Q14) | `indexerPublicDataProvider`, contract state stream, the indexer's action history |
| Post a bounty | Form, then a `postBounty` transaction | DApp Connector, proof server |
| "What goes public" review | Static, per template | Selective disclosure, made visible |
| Bounty detail | Ledger state: the bounty record and its listing (title and question) | Public params, deadline countdown from block time |
| Solve | Pure checker, then one `submit`, with progress shown: proving alone takes about 11 s on an idle machine, and the whole call took 2.5 minutes in the Q6 browser run on a loaded laptop, wallet approval included | Local proving, witnesses, NIGHT paid by the contract |
| My bounties / inbox | Ledger state and private state | Private state store, pure-circuit decryption |
| Refund | `refund` transaction | Block time |
| Post: choose the kind | Static | Reviewed work or verified answer (section 5) |
| Reviewed work: apply, submit, collect | Public state, the encrypted thread, then `claim`, `submit`, `collect` (planned) | Block-time windows, encryption to the poster, NIGHT paid on claim |
| Review | The decrypted submission, then `approve` or `reject` (planned) | Review clock, optional arbiter |
| Profile | Browser only; shared per application | Selective disclosure of a name and linked accounts |

## 12. Transaction sequences

### Post a bounty

```mermaid
sequenceDiagram
  autonumber
  actor P as Poster
  participant UI as Bounty app
  participant St as Private state store
  participant PS as Proof server
  participant W as Wallet
  participant N as Node
  participant I as Indexer
  P->>UI: Template, title, question, parameters, reward, deadline
  UI->>St: Load or create poster secret and key b
  UI->>UI: posterPk = b·G, refundTo = the wallet's own address
  UI->>UI: Run postBounty in the JS runtime (witnesses read private state)
  UI->>PS: Prove postBounty
  PS-->>UI: Proof
  UI->>W: balanceUnsealedTransaction (wallet adds the NIGHT and the DUST fee)
  W->>N: submitTransaction
  N-->>I: Block with the new bounty
  I-->>UI: Board update via subscription
```

### Solve and get paid

```mermaid
sequenceDiagram
  autonumber
  actor S as Solver
  participant UI as Bounty app
  participant PS as Proof server
  participant W as Wallet
  participant C as Bounty contract
  participant I as Indexer
  S->>UI: Pick a bounty, enter an answer
  UI->>UI: Pure checker passes locally
  UI->>PS: Prove commit (preimage and factor)
  PS-->>UI: Proof
  UI->>W: Balance, sign, submit
  W->>C: commit(digest, usableAt)
  UI->>UI: Wait until usableAt
  UI->>UI: Run submit: checker, ECDH, encryption, payout to the wallet's own address
  UI->>PS: Prove submit (the answer and e stay local)
  PS-->>UI: Proof
  UI->>W: Balance, sign, submit
  W->>C: Transaction
  alt Bounty OPEN and before the deadline
    C->>C: Store E and c, status SOLVED
    C-->>W: The reward, in NIGHT
  else Already solved or expired
    C-->>W: Transaction fails, nothing is paid out
  end
  C-->>I: Indexed
```

### Read the answer

```mermaid
sequenceDiagram
  autonumber
  actor P as Poster
  participant UI as Bounty app
  participant St as Private state store
  participant I as Indexer
  I-->>UI: Subscription: bounty SOLVED with E and c
  UI->>St: Load key b
  UI->>UI: S = b·E (pure circuit: no proof, no transaction)
  UI->>UI: k = H(S, bountyId), m[i] = c[i] − H(k, i)
  UI->>UI: Re-run the pure checker on m as a sanity check
  UI->>P: Show the answer
```

### Refund after the deadline

```mermaid
sequenceDiagram
  autonumber
  actor P as Poster
  participant UI as Bounty app
  participant PS as Proof server
  participant W as Wallet
  participant C as Bounty contract
  P->>UI: Refund
  UI->>UI: Run refund: blockTimeGte(deadline), status OPEN
  UI->>PS: Prove refund
  PS-->>UI: Proof
  UI->>W: Balance, sign, submit
  W->>C: Transaction
  C-->>W: The reward, in NIGHT, to refundTo. Status REFUNDED
```

### Private offer (v2)

```mermaid
sequenceDiagram
  autonumber
  actor Se as Seller
  participant C as Offer contract
  actor B as Buyer
  Se->>C: list: proof that checker(data) passes and c = Enc(k, data), commit(k)
  C-->>B: Listing shows "verified before you pay"
  B->>C: pay: escrow committed (price hidden), buyerPk, deadline
  B-->>Se: Escrow opening, encrypted to the seller (off-circuit)
  alt Seller claims before the deadline
    Se->>C: claim: kWrapped = k + H(ECDH(e, buyerPk)) for the committed k, reopen escrow
    C-->>Se: Shielded payout
    B->>B: Unwrap k, decrypt c
  else Deadline passes
    B->>C: refund: reopen own escrow commitment
    C-->>B: Escrow returned
  end
```

If the buyer sends a wrong opening, the seller can't claim, so they never reveal `kWrapped`, and
the buyer simply gets a refund. Neither side can cheat the other.

## 13. Midnight features: where each one does its job

```mermaid
flowchart LR
  PB(("Private<br/>Bounties"))
  PB --> C["<b>Contract</b><br/>Witnesses and private state<br/>Selective disclosure<br/>In-circuit checker<br/>Jubjub key exchange<br/>Verifiable encryption<br/>NIGHT escrow<br/>Block time deadlines<br/>Modules and pure circuits"]
  PB --> P["<b>Protocol</b><br/>Unshielded NIGHT<br/>Atomic transactions<br/>DUST fees"]
  PB --> T["<b>Tooling</b><br/>Local proof server<br/>Compact 0.37.0"]
  PB --> A["<b>App</b><br/>DApp Connector<br/>Indexer subscriptions<br/>midnight-js providers<br/>Persistent private state"]
```

| Feature | Its job here | In midnight-examples today (`382fba5`, 2026-12-26) |
|---|---|---|
| Witnesses and private state | Answer, `e` and key `b` never leave the device | Every example |
| Selective disclosure (`disclose`) | Only `E`, `c`, status and commitments go public | Every example |
| Commitments and hashing (`persistentHash`, `transientHash`) | Pseudonyms, checker, keystream | Many |
| ZK check of off-chain data | The checker runs inside the proof, before payout | zk-loan, calculator |
| Jubjub ops in-circuit (`ecMulGenerator`, `ecMul`) | Key exchange to the poster | **New use.** Only zk-loan, to verify Schnorr signatures. `voting` encrypts ballots, but off-circuit |
| Verifiable encryption | Proves `c` encrypts the checked answer | **New.** `voting` says its proof can't see inside its encrypted ballots |
| NIGHT escrow (`receiveUnshielded`, `sendUnshielded`) | Rewards held by the contract and paid straight to wallets | token-transfers moves NIGHT. **New here:** many bounties in one balance, paid to a third party or refunded |
| Block time (`blockTimeLt`, `blockTimeGte`) | Submit window and refund, in Unix seconds (verified) | `voting`, for its voting and counting windows. **New here:** refunds, and two-sided window checks |
| Modules (`import ... prefix`) | Shared building blocks | zk-loan only |
| Pure circuits in JS | Browser pre-check and decryption with the exact circuit math | zk-loan (`schnorrChallenge`) |
| Shielded escrow (`receiveShielded`, `insertCoin`, `mergeCoin`, `sendShielded`) | The unlinkable payout, in `private-payout/` only | shielded-chips (committed player escrow), private-tip-jar, token-transfers. **New here:** a third party claims |
| Domain-separated pseudonyms | Mark whose bounty or work it is without using a wallet key | shielded-chips and others |
| Atomic transactions | Delivery and payout land together or not at all | Implicit everywhere, central here |
| Local proof server | Private inputs proven on the user's machine | Every example |
| DApp Connector | Balancing, signing, submitting, endpoints | Example UIs |
| Indexer subscriptions | Live bounty board | Example UIs |

### What happens inside one `submit`

```mermaid
flowchart LR
  subgraph Device["Solver's device"]
    W1["Witnesses:<br/>answer, e"]
    JS["JS runtime runs the circuit"]
    PS["Proof server proves it"]
  end
  subgraph Chain["Midnight"]
    V["Node verifies the proof"]
    L["Ledger: E, c, status"]
    Z["NIGHT: the reward goes<br/>to the solver's wallet"]
    T["Block time check"]
  end
  subgraph Wallet["Wallet"]
    B["Balance with DUST fee"]
  end
  W1 --> JS --> PS --> B --> V
  V --> T
  V --> L
  V --> Z
```

## 14. Privacy model

| Data | Who can see it |
|---|---|
| **Wallets and amounts** | **Public.** NIGHT payments are unshielded: the poster's wallet is on every bounty they post, and the paid wallet is on the payout |
| The answer | Solver; poster after decryption. On-chain only as ciphertext |
| Title and question, reward, post time | Public, and permanent: written once at post time, never changed or removed. The post time is rounded to 5 minutes |
| Bounty ID | Public, and derived from a secret salt, so on its own it says nothing about the poster |
| Checker parameters, deadline | Public |
| Reward amount | Public |
| Which action a pseudonym took | Public: the indexer shows each transaction's circuit name (`postBounty`, `submit`, `refund`) |
| Price (private offer, v2) | Buyer and seller only 🔬 Q2 |
| Poster identity | Their wallet address, as `refundTo` and as the source of the reward, so a poster's bounties can be grouped. The pseudonym and encryption key are still separate per bounty, but no longer hide them |
| Solver identity | The wallet they name to be paid. Using a wallet kept for this is the only way to stay apart from another one |
| Payout destination | Public (section 9). Hidden only in `private-payout/` |
| Refund destination | Public, and fixed when the bounty is posted |
| Poster key `b`, solver scalar `e` | Private state, and `e` is discarded after proving |
| Fees | Paid in DUST |
| Reviewed work: who is assigned | A per-bounty pseudonym until the reward is claimed; then the paid wallet is public too. Their profile only if they share it: with the poster by default, or with everyone once assigned |
| Reviewed work: the submission and messages | Ciphertext to the poster; messages between the two parties' keys, carried by Nostr relays. Relays see the connecting IP, timing and ciphertext. Each bounty's inbox tag can be computed from the public bounty, so someone reading the chain and the relays can count a bounty's applications (not who sent them, or what they say). A relay can also tell which bounties one browser follows, and so connect a poster's IP address to their bounties and the wallet on them (third audit, M5). A thread's tag can only be computed by its two parties |
| Commitments (preimage, factor) | A digest and a time are public. Which bounty it's for, and the answer, aren't; the timing next to a later `submit` can suggest the bounty |
| Reviewed work: actions | Public, like every circuit name: assigned, submitted, approved, rejected, paid |
| Reviewed work: an appeal | The delivered link and messages go to the arbiter encrypted, over the same relays. The arbiter's id and contact key are public and the same on every bounty that names them |
| What someone typed but didn't send | Their browser only, encrypted with a key made from the account's identity secret |
| Metadata | Timing and transaction graph. Not hidden by the app |

## 15. Threat model

| Threat | Mitigation |
|---|---|
| Solver submits a wrong answer | The checker runs in the circuit, so no valid proof means no payout |
| Solver encrypts garbage or uses the wrong key | The proof binds `c` to `posterPk` through ECDH and the keystream |
| Poster refuses to pay | Payout and delivery are one transaction, and the solver commits first. A poster could still try to stop that transaction from landing ("Stopping a pending submission") |
| Poster claims their own bounty | A poster who knows an answer (always for `preimage`, and for `factor` when they generated N) can submit it themselves and take the reward back before the deadline. A solver loses effort but no funds. This can't be prevented in-circuit, so it is a stated trust assumption for those templates |
| Poster refunds early | `refund` requires `blockTimeGte(deadline)` |
| Solver submits late | `submit` requires `blockTimeLt(deadline)` |
| Two solvers race | The first to land closes the bounty, and the other then fails its `OPEN` check. A solver pays nothing in, so the loser only spends a fee |
| Copying a pending submission | Only the poster can read it, and in preimage and factor they could submit the answer first. The solver commits to the answer beforehand, so a copy is always `commitDelay` behind (section 7; third audit, H1). A copy only helps if the submission is stopped (next row) |
| Stopping a pending submission | Adding entries raises its cost past its limit, so a poster could read an answer and never pay. The app leaves room in the limit (section 7), and none of 30 added entries stopped a call that had it, in any contract. A poster who searches for IDs next to the target adds more per entry, with 16 times the searching for each step, so a resend leaves more room still. A solver who doesn't approve a resend, or a client that doesn't raise the limit, is exposed (fifth audit, H1) |
| Reviewed work: a board where silence never pays | The contract accepts a collect window of a second. The app refuses to join a board with less than 7 days (fourth audit, M1) |
| Someone posts with another person's refund wallet to look like them | The app calls it "Refunds go to", not the poster. It costs the reward if nobody solves the bounty (fourth audit, L1) |
| A later ledger stops accepting a board's keys | Nobody can upgrade a board, so its rewards would be stuck. No such change is known. Keep deadlines short before an upgrade (fourth audit, L5) |
| One bounty is paid from another's reward | All rewards share one balance. Each bounty records its own amount, pays exactly that, and closes in the same call (section 9) |
| A refund is sent somewhere else | `refund` takes no address. It pays the `refundTo` saved at post time |
| Someone changes the paid wallet on a pending transaction | The address is a circuit argument, so the proof no longer matches |
| A poster posts all their NIGHT and can't pay fees | DUST comes from NIGHT in the wallet. The post form warns when almost none would be left |
| Concurrent calls from one user | Calls run one at a time, with one private-state store per user (two at once collided on the store's lock in Q2) |
| Small answer space | The checker itself can leak the answer (a 4-digit PIN can be brute-forced). In `preimage` the target is the answer's public hash, so a short answer can be found by hashing guesses, and the same answer posted twice shows the same target (seen in Q6). The UI warns about short and reused answers, and templates avoid it |
| Field wraparound in a checker | Checkers use bounded `Uint` arithmetic (`p × q = N` with no modular wrap) |
| Invalid or low-order `posterPk` or `issuerPk` | `postBounty` rejects them: the proof checks the key is on the curve and in the prime-order subgroup, and an assert rejects the identity point, which would make every shared key public |
| Biased issuer signatures | `signing.ts` draws Schnorr nonces uniformly modulo the subgroup order. An earlier version drew them from 248 bits, which leaks enough to recover an issuer's key from roughly a hundred signatures |
| A signature made for another app | Signed-record bounties pin a schema tag in `record[0]`, so a zk-loan attestation from the same issuer doesn't qualify |
| A submit that lands after the deadline | Rejected, and nothing is paid (network test D5). The UI warns near the deadline, because a submit takes minutes to prove, approve and land (2.5 minutes in the Q6 browser run) |
| A wallet or hosted prover sees the proof's inputs | The app proves locally by default. Choosing wallet proving shows a warning first, because the wallet, or the hosted service it may use, sees the secret inputs: the poster's identity secret, or the solver's answer (Q10) |
| The title or question identifies the poster | The text is public and permanent, and the same writing style or details across bounties can link them, on top of the poster's wallet address. The post screen's review step shows the text under "what goes public" |
| Bounty ID squatting | Fixed in the second audit (L3). `postBounty` derives the ID in the circuit from a secret salt and the poster's identity secret, so someone who copies a pending post gets a different ID. |
| Board spam | Listings are permanent and up to the ledger's 32 KiB cell each. A deploy-time minimum reward and minimum open window make each post lock capital, not only fees (second audit, L1) |
| A misleading listing | The text is the poster's word, not checked. The app shows the on-chain parameters as the authoritative ones, and a wrong answer is rejected before anything is proved, so a solver loses effort, not funds (second audit, S1, planned) |
| The board's deployer swaps a circuit | Midnight.js normally gives the deployer a key that can replace any circuit, and so take escrowed rewards. `deploy.ts` deploys with an empty maintenance authority instead, so nobody ever holds one. A deployer writes the whole deploy, though, so before joining, the app also refuses a board with an upgrade key, an extra circuit, or a second verifier key under an older version (section 22, F1) |
| The board's deployer rigs its starting state | A deployer can skip the constructor and write any state: settings that make every payout proof fail, or bounties that show more than they hold. Before joining, the app runs the constructor again with the board's settings and requires the state it was deployed with to match byte for byte (third audit, H2 and H3) |
| Poster loses key `b` | Key backup in the app: one file with every board contract's private state, exported by midnight-js and encrypted under the passphrase. A new browser restores it before or after joining |
| `transientHash` changes at a hard fork | The app pins its runtime version. It decrypts when the poster clicks and doesn't keep the plaintext, so posters should read and save answers before an upgrade |
| A buyer re-shares purchased data (v2) | Inherent to selling data. Out of scope |
| Reviewed work: the poster never reviews | The review clock: once it runs out, the contributor collects without an approval |
| Reviewed work: the poster rejects good work | The optional arbiter can overturn it. Without one, the contributor trusts the poster, as on today's bounty programs, but can't be ghosted |
| Reviewed work: a contributor claims and never delivers | The assignment ends with the delivery window, and anyone can `reopen` the bounty |
| Reviewed work: someone keeps re-claiming to block a bounty | Applicant mode, the default, isn't affected. In first-to-claim mode the poster can give notice with `release` on an assignment that hasn't submitted (section 5, "Squatting") |
| Reviewed work: the poster reads a delivery and drops the claim | `release` always leaves at least `slack` to deliver and never touches the record a pending `submit` was proved against, so that delivery still lands (third audit, M2) |
| Reviewed work: someone poses as the contributor in chat | The app remembers the contact key of whoever was assigned, and each message proves its author (third audit, M3 and M4) |
| Reviewed work: a contributor submits and never collects | The collect-by limit: once it passes, the poster can take the reward back (section 5) |
| Reviewed work: someone copies a submission | Submissions are encrypted to the poster, so there's nothing public to copy |
| Reviewed work: the arbiter sides with the poster unfairly | A stated trust assumption: the arbiter is named at post time, so contributors can choose not to apply. An arbiter can only overturn a rejection, so siding with the contributor unfairly costs the poster the reward |

## 16. Checker templates (v1)

| Template | The bounty asks for | Public parameters | Private answer | Why it's in v1 |
|---|---|---|---|---|
| `preimage` | x with `transientHash(x) = target` | target | x | Smallest circuit, used by the spike |
| `factor` | p, q > 1 with `p × q = N` | N (4 to 2^128 − 1, range-checked at post time), in the same `target` slot | p (smaller, 64-bit) and q (128-bit) | The classic ZKCP demo. Built: the product stays below 2^192, so fake factors that only multiply to N modulo the field fail, and every factorisation of a valid N can be submitted |
| `signed-record` | An issuer-signed record of a given type whose field f ≥ X | issuer key, schema tag, f (1 to 3), X | Record and signature | Real data-marketplace use. Built: zk-loan's Schnorr module verifies the signature in-circuit, `record[0]` must equal the bounty's schema tag so signatures made for other purposes don't qualify, and f is compared as a 64-bit integer. Binding a record to a subject is the issuer's job |

Rule from Q1: checkers use `transientHash` wherever they can. A SHA-256 (`persistentHash`)
checker made the core circuit 8x bigger (k = 14 instead of 11) and about 3x slower to prove.

## 17. Target stack

Every public network runs Ledger 9: Mainnet moved on 2026-11-06, Preview was reset as a new chain
the same week, and Preprod moved on 2026-11-09 in an in-place upgrade (its contracts and balances
carried over). **The project targets Ledger 9 only**; spike Q16 showed the contracts need only
mechanical changes ([Q16](spike/q16-ledger9/RESULTS.md)). The last Ledger 8 build stays reachable
at the `ledger-8-final` tag. Versions follow midnight-examples' `toolchain.json` at `382fba5` (2026-12-26).

| Component | Version (Mainnet, Preview, Preprod) |
|---|---|
| Compact compiler | 0.37.0, language 0.29 (`compact compile +0.37.0 ...`). Boards deployed from 0.36.1 builds should be redeployed: a recompile can change verifier keys |
| `@midnight-ntwrk/compact-runtime` | 0.22.0 |
| Midnight.js | `@midnightntwrk/midnight-js-*` 6.0.0 (Node 22.12 or later); `ledger-v9` 1.0.2 and `onchain-runtime-v4` 4.0.2 underneath |
| Wallet SDK | `@midnightntwrk/wallet-sdk` 2.0.1 |
| DApp Connector API | 4.1.0 |
| Ledger | `@midnightntwrk/ledger-v9` |
| Node / indexer / proof server | 2.1.101 / 4.4.101 / 9.0.2 on Preview and the local devnet. Preprod and Mainnet run node 2.1.300 |
| Networks | Preview for testing (Preprod works too, through Blockfrost). The examples' local devnet runs Ledger 9 since their `953f864` (node 2.1.101, indexer 4.4.101); our devnet suites still run on Preview at the gate into `main` |
| Block time | Seconds since the Unix epoch (`blockTimeLt`/`Gte` take a `Uint<64>`) |

What moving to Ledger 9 changes here, from Q16:
- **Contracts:** an exact `pragma language_version 0.28`; curve scalars cast to `JubjubScalar`
  (`ecMul` and `ecMulGenerator` take typed scalars); integer literals cast to `Field` where a
  `Field` argument is expected. Every verifier key changes, and ZKIR v3 prover keys are about 4.5
  times larger (`submit` 98.6 MB, against 21.6 MB).
- **JS:** the constructor and impure circuits return Promises; `createCircuitContext` takes one
  options object; imports move to `/v9` subpaths; providers use `forContract(address)`, a network
  `config`, and Ledger 9 wallet and node wrappers.
- **The design doesn't change.** The escrow, the merged payout and refunds work on Preview.
- **Correction (2026-11-14): #839 does reach us.** Q16 concluded that the coin issue
  ([midnight-ledger#839](https://github.com/midnightntwrk/midnight-ledger/issues/839)) couldn't,
  because our payouts spend a coin in full. That was wrong: the issue is the client under-declaring
  the bytes a contract writes when it stores a coin, because the node stores the coin's real
  position in the commitment tree. `postBounty` stores the reward coin, and on 2026-11-14 one
  `postBounty` on Preview was rejected with `Custom error: 104`, the code the issue produces. It
  depends on the chain's tree position, which is why Q16's posts landed. The fix was validated
  upstream on 2026-11-13 and so far ships only in release candidates (`ledger-v9` 1.0.2-rc.0,
  Midnight.js 5.0.1-rc.1). **Fixed in the final releases**, `ledger-v9` 1.0.2 (2026-11-16)
  and Midnight.js 5.0.1 (2026-11-17), so also in the 6.0.0 we now use.
- **New in Ledger 9 and not used yet:** contract events (the activity feed could read them instead
  of comparing states), ECDSA over secp256k1 and Keccak (a signed-record issuer could use an
  ordinary secp256k1 key), and cross-contract calls (unshielded only so far, so they don't help a
  shielded escrow).

## 18. Open questions and spike results

| # | Question | Status | Result |
|---|---|---|---|
| Q1 | Is `submit` provable in reasonable time and size? | ✅ Answered | Crypto core k = 11, proves in 0.4 s on an idle runner; SHA-256 checker k = 14. [Results](spike/q1-proof-size/RESULTS.md) |
| Q2 | What exactly is public after `postBounty`, `submit`, `refund`? | ✅ Answered | Escrow coin public as designed; solver's coin, payout nonce and wallet keys never public; action names public. [Results](spike/q2-escrow/RESULTS.md) |
| Q3 | Can a coin received in the same transaction be the **first** merge input? | ✅ Works | One-transaction `submit` paid out on a local devnet, no effects-budget error. [Results](spike/q2-escrow/RESULTS.md) |
| Q3b | Does the one-transaction payout pass the same leak check as Q2? | ✅ Answered | Yes: solver's coin, payout nonce, wallet keys and secret never public. [Results](spike/q2-escrow/RESULTS.md) |
| Q4 | Do pure circuits off-chain reproduce the circuit's `ecMul` and `transientHash`? | ✅ Answered | Poster decrypts exactly; a wrong key doesn't (JS runtime). [Results](spike/q1-proof-size/RESULTS.md) |
| Q5 | Does a failing `submit` leave no partial state? | ✅ Answered | Bad calls are rejected before proving. Racing submits: one wins, the other is rejected whole and the loser keeps their coin. [Results](spike/q2-escrow/RESULTS.md) |
| Q6 | Can the wallet (Lace, 1AM) balance a transaction that pays in and receives a payout? | ✅ Yes with 1AM | On Preview, 1AM funded the reward escrow from the poster's shielded tokens, and a solver holding none of the token submitted with a zero-value coin and received the reward. Refund and in-browser decryption worked too. Two first attempts failed inside the wallet and passed on retry, so the UI offers a retry. Lace not run yet. [Results](spike/q6-wallet/RESULTS.md) |
| Q7 | Block time units and drift | ✅ Answered | Unix seconds; deadline checks enforced on chain. [Results](spike/q2-escrow/RESULTS.md) |
| Q8 | Persistent, encrypted browser private state | ✅ Answered | The UI template's store (midnight-js's LevelDB provider on IndexedDB, passphrase-encrypted, per wallet account) kept the poster's identity secret and key seed across re-joins on Preview: refund and decrypt both worked afterwards. midnight-examples checked the reload round trip and wrong-passphrase refusal for the same store. [Results](spike/q6-wallet/RESULTS.md) |
| Q9 | `JubjubPoint` and vectors inside ledger map values | ✅ Answered | Stored in `Bounty` and `Delivery` structs, read back and decrypted in the runtime. [Results](spike/q11-full-submit/RESULTS.md) |
| Q10 | Which prover may a user's wallet use? | ✅ Decided | Every circuit has secret inputs, so the app proves on a local proof server by default. Wallet proving is an opt-in, with a warning that the wallet, and any hosted prover it uses, sees the proof's inputs (on the solve screen, the answer). It isn't blocked, so users without a local proof server aren't shut out |
| Q11 | Cost of the full `submit` (checker, key exchange, encryption, escrow) | ✅ Answered | k = 16, about 11 s to prove on an idle runner; the escrow sets the size. [Results](spike/q11-full-submit/RESULTS.md) |
| Q12 | Can a solver's coin be zero-value? | ✅ Answered | Yes: a solver holding none of the reward token submitted with a zero-value coin, was paid in full, and the payout passed the Q2 leak checks. Solvers don't need the token, and the contracts accept a zero-value solver coin (the reward must still be non-zero). [Results](spike/q2-escrow/RESULTS.md) |
| Q13 | Reviewed work: can the contract enforce an exclusive claim window and a review clock with block-time comparisons only, keep the collect unlinkable, and let an arbiter overturn a rejection? | ✅ Works on a devnet | The contract passed 18 simulator tests: two-sided window checks, silence pays, collect merges a fresh coin first, arbiter overturn, refund. It found two gaps: squatting and rewards locked if nobody collects. Both are fixed in the template, `bounty_reviewed_work` (`release` and the collect-by limit), which passes 25 simulator tests and 5 devnet tests (2026-11-02): applicant mode end to end with the Q2 leak checks, silence pays on real block time, first to claim with `release`, and the collect-by refund. A wallet run is still to do. [Results](spike/q13-reviewed-work/RESULTS.md), devnet test `src/test/bounty_reviewed_work.test.ts` |
| Q14 | Can the UI read a contract's history (activity, post times, paid amounts) from the indexer? | ✅ Answered | Yes: `contract(address) { actions(limit) }` on the Preview indexer lists every action with its circuit name, block timestamp (in milliseconds) and the state after it. It doesn't say which bounty changed (compare states), and it doesn't page by offset. Post time and amount are simpler written into `listings` at post time, which they now are (section 7). [Results](spike/q14-indexer-history/RESULTS.md) |
| Q15 | Can bounty chat run over public Nostr relays? | ✅ Answered | Yes: five of seven relays took our events, delivered them live in 150 to 480 ms, returned them by thread tag, and kept only the newer version of an edit. Every one took 4 KiB; some refused 16 or 64 KiB, one banned the IP. `nostr-tools` adds 16.6 KB gzipped. After 19 hours four of the five relays still had the events and one had dropped them, so the app also keeps them in the browser; a week still to check. [Results](spike/q15-nostr-chat/RESULTS.md) |
| Q16 | Does Private Bounties work on Ledger 9 (compiler 0.36.0, Midnight.js 5)? | ✅ Yes | All four devnet suites pass on Preview in CI (2026-11-14, [run](https://github.com/Kanasjnr/Midnight-private-bounties/actions/runs/43594657389)): preimage D1 to D5, factor, signed record, and reviewed work W1, W2, W3 and W5, 13 of 13. The node's rejections in that run are the ones the tests expect: `NullifierAlreadyPresent` for the race loser, a failed transcript replay for the late submit. Open: `postBounty` can be rejected with `Custom error: 104` (midnight-ledger#839, fixed upstream, final release pending); it's intermittent, and didn't hit this run. The two-solver race failing locally was the proof server's 10-job queue, not Ledger 9. [Results](spike/q16-ledger9/RESULTS.md) |
| Q17 | Can the contract hold NIGHT from the connected wallet and pay it out, with no token of our own? | ✅ Yes on a local devnet | Posting and locking are one transaction; a correct answer is paid at once, accepted work is claimed, and an expired bounty goes back to the poster's wallet whoever sends the refund. Payouts are public. Not run with 1AM yet. [Results](spike/q17-night-payments/RESULTS.md) |

## 19. Build plan (tentative)

```mermaid
flowchart LR
  W1["Week 1<br/>Oct 21 to 27<br/><br/>Spike<br/>Q1 to Q9"]
  W2["Weeks 2 and 3<br/>Oct 28 to Nov 10<br/><br/>Contract<br/>modules, templates,<br/>unit and adversarial tests"]
  W4["Weeks 4 and 5<br/>Nov 11 to 24<br/><br/>UI and security pass<br/>board, post, solve,<br/>inbox, decrypt, refund"]
  W6["Week 6<br/>Nov 25 to Dec 1<br/><br/>Preprod run,<br/>demo and write-up"]
  W7["December<br/><br/>Split into examples<br/>once fully tested"]
  W1 --> W2 --> W4 --> W6 --> W7
  W1 -.->|"if Q1 or Q2 fails"| R["Shrink the payload<br/>or rework the escrow,<br/>then re-run the spike"]
  R -.-> W1
```

| Phase | Dates | Exit criteria |
|---|---|---|
| Spike | Oct 21 to 27 | Q1 to Q9 answered with numbers, or a design change agreed |
| Contract | Oct 28 to Nov 10 | Three templates, simulator tests plus adversarial cases passing |
| UI and security | Nov 11 to 24 | Full flow working on the local network, security pass done |
| Reviewed work | Nov 2 to 14 | Q13 answered, then a fourth template with simulator and devnet tests |
| Preprod and demo | Nov 25 to Dec 1 | End-to-end run on Preprod, demo recorded, write-up drafted |
| Examples | December | Modules split out with their own tests and docs |

## 20. Splitting into examples

Only after the full app is built and thoroughly tested:

```mermaid
flowchart LR
  PB["Private Bounties<br/>full app"]
  PB --> X1["In-circuit key exchange<br/>ECDH on Jubjub"]
  PB --> X2["Verifiable encryption<br/>keystream proven in a circuit"]
  PB --> X3["Third-party escrow claim<br/>with an unlinkable payout"]
  PB --> X4["Deadlines and refunds<br/>with block time"]
  PB --> X5["Persistent browser<br/>private state"]
```

## 21. References

- Atomic and Fair Data Exchange via Blockchain, ACM CCS 2024: https://dl.acm.org/doi/10.1145/3658644.3690248
- cont-pay, a ZKCP prototype (CCS 2020): https://github.com/security-kouza/cont-pay
- Algebraic Zero-Knowledge Contingent Payment: https://eprint.iacr.org/2024/1930.pdf
- SmartZKCP, practical attacks on ZKCP marketplaces: https://www.sciencedirect.com/science/article/pii/S209672092400085X
- Compact standard library at `compactc-v0.31.1`: https://github.com/LFDT-Minokawa/compact/blob/compactc-v0.31.1/compiler/standard-library.compact
- midnight-examples `shielded-chips/contract/roulette.compact`: committed escrow and payout-nonce privacy
- midnight-examples `zk-loan/contract/schnorr.compact`: Jubjub ops, scalar reduction, modules, pure circuits
- Midnight docs: https://docs.midnight.network

## 22. Review, 2026-12-27: what holds, what doesn't, what's next

Checked against the Compact 0.37.0 and 0.38.0 release notes, Midnight.js 6.0.0, the docs'
compatibility matrix and midnight-examples at `382fba5`. The move to 0.37.0 and Midnight.js 6.0.0 was
made the same day: typechecks, the simulator, UI and app tests, and a CI build with proving keys pass. **Not run yet on
these versions:** the Preview suites.

### What holds

- **The core design:** checker, key exchange, encryption and payout in one proof and one transaction, now after a small commitment.
- **The contract code:** all five contracts compile on 0.37.0 and 0.38.0 with only the language
  pragma changed (0.29 and 0.30).
- **The payout trick:** merging the solver's fresh coin first is still what upstream documents.
- **The novelty:** no example does an in-circuit key exchange or verifiable encryption, or lets a third
  party claim a shielded escrow.

### What doesn't hold

| Was | Now |
|---|---|
| Compiler 0.36.1, runtime 0.21.0, Midnight.js 5.0.1 | **Moved** to 0.37.0, 0.22.0 and 6.0.0, as in the networks' matrix and the examples. They move together: Midnight.js 6 refuses 0.36 artifacts |
| `@midnight-ntwrk/midnight-js-*` | `@midnightntwrk/midnight-js-*`; the old scope stops at 5.0.1. On 0.37.0 the Compact runtime keeps the old scope |
| Node 2.1.101 everywhere | Preprod and Mainnet run 2.1.300; Preview is on 2.1.101 |
| Block time is new to the examples | `voting` uses it, along with Merkle trees and nullifiers |
| `main` is the current build | `main` is still the Ledger 8 build, which no network runs. The Ledger 9 work is on `next-release` |

**Stay off 0.38.0 for now.** It renames the runtime package, and the matrix still lists 0.37.0.

### Fixed before splitting

| # | Finding | Fix (2026-12-27) |
|---|---|---|
| F1 | **The deployer could change the rules.** Midnight.js installs a single-key maintenance authority, whose holder could replace `submit` or `refund` while rewards are locked | `contract/deploy.ts` deploys with an empty committee and a threshold of 1. There is never a key, and only one transaction to approve. The app refuses to join a board that has one, or that carries an extra circuit or a second verifier key, which `findDeployedContract` doesn't notice. Checked in memory against `ledger-v9`: it rejects unsigned and signed takeovers, and accepts the same update on a normal deploy. **Not run on a network yet.** The cost: a board can't be upgraded, so a new toolchain means a new board |
| F2 | **`bounty_reviewed_work`'s constructor checked nothing.** A huge `collectWindow` made `collect` and `refund` both fail, locking the reward. Zero meant silence never pays, and a `slack` of zero blocked every claim | Both must be above zero, `collectWindow` at most a year and `slack` at most a day. A deployer can skip the constructor, so the app runs it again and compares before joining |
| F3 | **Refunds were linkable** to a poster someone already suspected | The poster's fresh coin is merged first, as in `submit`. The prover key doubles, to `submit`'s size |

### The third audit

It found three high-severity problems, all fixed the same day ([report](docs/security-audit-3.md)): a poster
could take the answer from a pending submission, and a rigged board could lock rewards or show fake ones.
The fixes change the contracts, so existing boards can't be joined and new ones are needed. **Run on Preview
for verified answers (2026-12-27, [run](https://github.com/Kanasjnr/Midnight-private-bounties/actions/runs/52087706103)):
5 of 6 tests pass**, among them the commit, the submit, the payout and a submit that lands after the deadline. The
two-solver race failed: both solvers committed at the same moment, and the node rejected one commit without saying why.
The likely cause, repeated in the simulator, is the cost limit each transaction carries: its cost on the state it was made
from, plus 20%. While the set of commitments is small, one more entry can cost the next commit more than that. It's refused
every time when the board had exactly one commitment, as in that run. Nothing is lost, because a commit pays nothing in. The app
and the network suites now send a refused commit again (`contract/retry.ts`). All four suites, the race among them,
passed on Preview on 2026-12-28 ([run](https://github.com/Kanasjnr/Midnight-private-bounties/actions/runs/52179778210)). Accepted for now: relays can link a poster's bounties (M5).

### Enhancements

| Change | Why | Status |
|---|---|---|
| Use the standard library's `jubjubSchnorrVerify` instead of the vendored `schnorr.compact` | Less custom cryptography to teach and audit | 🔬 Signing must match its challenge, and existing signed records may stop verifying |
| Type curve scalars as `JubjubScalar` from the witness on | Drops the `Field` casts and the 248-bit workaround | Small |
| Emit a `Misc` event (32-byte name, 256-byte payload) with the bounty ID for each action | The feed wouldn't have to compare whole contract states | 🔬 The indexer's `contractEvents` query is in beta; measure the cost |
| secp256k1 or P-256 issuers for `signed-record` | Issuers could use ordinary keys | 🔬 Proving cost unknown |
| Private offers with a hidden price (v2) | The strongest privacy feature not built yet | After the split |

**Ledger 10 is experimental, with no public network.** It would replace `QualifiedShieldedCoinInfo` and
`insertCoin` with plain `ShieldedCoinInfo`, so the escrow module needs a rewrite (it already fails to
compile with `--feature-ledger-10`). It also adds in-circuit proof verification, which might allow
checkers that aren't fixed at deploy time. Keep coin handling inside `escrow.compact` so only that
file and the ledger declarations change.

### The examples to split out

| Order | Example | Why |
|---|---|---|
| 1 | Verifiable encryption, with the key exchange | New, small and reusable. The two make little sense apart |
| 2 | Third-party escrow: claim, deadline, refund, in NIGHT and with an unlinkable shielded payout (`private-payout/`) | New as a whole; folds in the block-time example |
| 3 | Private Bounties itself | The advanced example that combines them |

Persistent browser state doesn't need its own example: the examples' UI template already has it.
Each needs a `README.md`, an `AGENTS.md`, and simulator and network suites. This repo has no root
`README.md`, `AGENTS.md` or `tutorials/` yet.

### Order of work

1. Move to 0.37.0 and Midnight.js 6 and regenerate `ui/` (done), and run every suite in CI.
2. Fix F1, F2 and F3, then the third audit and its fixes (done), and run the Preview suites.
3. Repeat the 1AM wallet run on this version (done on Preview, 2026-12-27).
4. Merge `next-release` into `main` (done, 2026-12-28).
5. Pay rewards in NIGHT (section 23; contracts and app built, run on a local devnet), then the Preprod run.
6. Split out the examples in the order above.

## 23. Rewards in NIGHT (built 2026-12-28)

Someone who posts a bounty expects to pay with what's in their wallet, and whoever earns it expects that
to arrive in theirs. The first version created its own test token and minted it before anyone could post. Now the bounty
contract holds **NIGHT**: no token to create, no minting and no separate deposit. Spike Q17 ran every money path on a
local devnet first ([results](spike/q17-night-payments/RESULTS.md)).

| Step | What happens |
|---|---|
| Create a board | Two transactions, one for each kind of bounty. They cost only DUST |
| Post | The poster's wallet pays the reward into the contract, in the transaction that posts the bounty |
| Verified answer | The solver commits, waits, then submits. A correct answer is paid to their wallet in that transaction |
| Reviewed work | Accepting moves no money. The contributor then claims, to their connected wallet. If the poster never reviews, they can claim once the review time runs out |
| Refund | After the deadline anyone can send it, but only to the wallet saved when the bounty was posted. A contract can't act by itself, so someone has to |

**What changed in the contracts:** `night_escrow` replaced `escrow`; each bounty stores its reward and refund wallet;
`rewardColor`, the escrow coins and the zero-value coin are gone. The commit step, encryption, windows and arbiter
stayed. Boards made before this can't be joined, so new ones are needed.

**Mainnet:** most NIGHT there is still on Cardano, and the bridge to Midnight is off until governance enables it,
so contracts that move NIGHT fail on Mainnet until then.

**Not chosen:** a vault that swaps NIGHT for a shielded token. It would hide who gets paid, but adds a deposit and a
withdrawal to every bounty.

| Checked | How |
|---|---|
| Every money path, and the shared balance over a mixed order of bounties | Simulator tests of all four contracts |
| The app's checks agree with the circuits | In-memory tests in `ui/` and `app/` |
| The same with real proofs, for all four contracts | Network suites on a local devnet, 2026-12-28: verified answers, a two-solver race, a late answer, a refund sent by a stranger, and reviewed work accepted, unanswered, cut short and never claimed |
| A post that fails on chain doesn't cost the reward | The same suites. Only the DUST fee is spent, but the wallet can hold the NIGHT back for a few minutes or more before it's ready to spend again |
| A poster can't stop a submission with room in its limit | D7 on the local devnet: two posts landed while each submission was held back. The one with the usual limit was refused, and the one with room paid the solver |

All four network suites, D7 among them, then passed on Preview on 2026-12-28 with the fixes from the fourth and fifth
audits ([run](https://github.com/Kanasjnr/Midnight-private-bounties/actions/runs/52289237089)).

**With 1AM on Preprod (2026-12-28):** a verified answer was posted, committed to and paid, and reviewed work was posted,
assigned, submitted, accepted and claimed. The calls with room in their limit cost 2.24 DUST (`commit`), 2.74 and 2.57
(`submit`) and 2.70 (`collect`); the others cost 0.26 to 0.97.

🔬 Open with 1AM: a refund, factor and signed-record bounties, a resend (1AM may go on counting a dropped transaction as
pending), and whether posting all of a wallet's NIGHT leaves enough DUST for its next transaction.

**App changes after that run (2026-12-28).** A walk through every role found places where the app was right on chain but
left someone stuck. These are app changes only; the contracts are the same:

| Was | Now |
|---|---|
| A contributor whose work was rejected saw the bounty reopen, with no word to them | They're told, see what they sent, and keep the chat. The poster has to give a reason, which goes to them privately |
| An arbiter had to find the work and judge it without seeing it | It's in their My bounties and the bell, the contributor can send them the work, and both sides can write to them |
| Changing the wallet's account left the old one's page open | The page stops until the wallet is back or the person moves to the new account, and it's checked again before each approval |
| Marks such as "backed up" were shared by every account in a browser | They're kept per account |
| A reload lost a typed answer, or a long post | Drafts are kept, encrypted |
| A transaction that failed after sending might have landed, so it couldn't be retried safely | The app looks for its result on chain first |
| Fees showed up first in the wallet | Each step shows its fee, from the Preprod costs above, and warns when the DUST is short |
| A review time running out was silent | Deadlines show in the bell, and can go in a calendar file |

They were checked by unit tests and by walking the app against the compiled contracts in memory, with a stand-in wallet.
🔬 Still to do with 1AM.
