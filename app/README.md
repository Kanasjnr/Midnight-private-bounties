# Private Bounties app

The project's own frontend, in Midnight's palette and built from the design
canvas. `../ui` stays the plain, template-generated page (the one spike Q6 ran
on, and the one that can move into midnight-examples). This app reuses
`../ui/src` instead of copying it:

| From `../ui/src` (`@/…`) | What for |
|---|---|
| `providers/wallet-context.tsx`, `providers/midnight-providers.tsx` | Wallet connection, the providers bundle, the passphrase-locked private-state store |
| `hooks/use-deployment.ts`, `use-contract-state.ts`, `use-wallet-balances.ts`, `use-dust-balance.ts` | Join or deploy a board, the live ledger, balances |
| `midnight/private-bounties-api.ts` | Every contract call and pre-check (`postNewBounty`, `submitAnswer`, `readAnswer`, `refund`, `actionError`, `postError`), tested against the compiled circuits |

The app's own code is under `~/…` (`src/`).

## Screens

| Route | Screen |
|---|---|
| `#/` | The board: totals, open and closed bounties, search and sort, what needs you, proving status |
| `#/setup` | One screen at a time, and only the ones this browser needs: wallet, passphrase, then the proof server or DUST if either is missing, then a board (from an invite, or a new one). An invite to a board that's already open adds the kinds of bounty this browser didn't know. It leads back to the bounty that sent you there |
| `#/settings` | Board settings: the board's name and invite link, your arbiter code, the board's other bounty types, where proofs are made, the backup, and changing boards |
| `#/post` | Choose the kind: reviewed work or a verified answer |
| `#/post/answer` | Post a verified answer: pick the template (preimage, factor or signed record), fill in its checker (the answer, N, or the issuer, record type, field and threshold), then review |
| `#/post/work` | Post reviewed work: the reward, who works on it (applicants or first to claim), the delivery and review windows, the final deadline, an optional arbiter, then a review |
| `#/b/<contract>/<id>` | One verified-answer bounty, of any template. Solvers check their answer (a phrase, two factors, or a signed-record file) in the browser, then submit; posters open what was sent here. After the deadline, anyone can send the reward back to the poster's wallet |
| `#/issue` | For issuers: make a signing key, sign records into files for their holders |
| `#/w/<contract>/<id>` | One piece of reviewed work, by role. Anyone applies (an application code) or takes it on; the assigned contributor submits a link, and claims the reward once it's accepted; the poster reads applications, assigns, gives notice, opens the link, accepts or rejects with a reason, and refunds an unearned reward; the arbiter reads what the contributor sends them and overturns a rejection; anyone reopens work whose window ran out |
| `#/mine` | What this account posted, applied for, works on, arbitrates or solved: your turn, waiting, finished |

A board is up to four contracts, all paying in NIGHT: the preimage,
reviewed-work, factor and signed-record templates. Its code is their
addresses joined by dots in that order, with empty places for ones it doesn't
have (a single address, or two, still works). An invite link carries the code,
and joining it joins them all. "Create board" makes the first two contracts,
two approvals that cost only DUST, saving each part as it lands
(`src/lib/create-board.ts`), so a failure only repeats what's missing. Board
settings adds the other two. Each contract after the
first lives in a slot (`src/hooks/use-contract-slot.ts`): its providers, join
and live state, built from stores.

**Signed records.** A record is four numbers: its type, then three fields.
The type is an app convention: its name, as UTF-8, is the first number, and
known types name their fields ("Bank statement v1": amount, issued at,
subject). The contract only checks that the first number matches the
bounty's. An issuer signs with the same Schnorr signing as
`contract/signing.ts`, in the browser, and hands the holder a JSON file with
the record, the issuer's key and the signature.

**Application codes.** In applicant mode, the applicant writes a plan (and,
if they want, a name and links). The page encrypts it to the poster's key for
that bounty and turns it into a code the applicant sends however the
description says. The key comes from the template's pure `applicationKey`,
and AES-GCM in the browser does the encryption, with the bounty ID bound in.
The poster pastes the code to read it and assign. Nothing about an
application goes on chain.

Every transaction shows in the tray at the bottom right, step by step:
running the circuit, proving, wallet approval, sending, waiting for a block.
The steps come from wrapping the providers (`src/tx.tsx`), in the order
Midnight.js 5 calls them. A failed call says whether anything could have
been sent, and offers a retry (spike Q6 saw first attempts fail in the wallet
and pass on retry).

**Rewards.** The reward leaves the connected wallet as NIGHT when the post is approved, and goes straight to the
wallet of whoever earns it. `payTo` in `src/session.tsx` asks the wallet for its address again just before each call,
and stops if the account changed since the page showed it. Amounts are in STAR inside the app (10^6 to a NIGHT) and
shown as NIGHT. Wallets and amounts are public, and each screen that moves money says so. `src/components/money.tsx`
holds the reward field, the refund and the payment notes.

## What it adds on top of the api file

- **Listing text is treated as untrusted** (second audit, S1). Titles and
  questions are shown with bidi overrides, zero-width and control characters
  removed (`src/lib/sanitize.ts`), and the page says when it removed some. A
  bounty whose text copies an earlier one is flagged on the board. Anyone can
  hide a bounty from their own board (kept in this browser only).
- **Posting checks the answer before it's published.** The strength note warns
  when the answer is short enough to find by hashing guesses, and posting is
  blocked when another bounty on the board has the same answer hash.
- **Decrypted answers are re-checked** against the hash the bounty was posted
  with.
- **Per-account marks** in localStorage, per network, board and wallet account: hidden
  bounties, answers already read, bounties solved, applied for or worked on. Losing them loses
  only the marks, never keys or funds.
- **Key backup** (`#/backup`, from the account menu). One file holds the
  private state of every contract on the board, exported by midnight-js and
  encrypted under the store's passphrase, plus the board code and token
  address. Restoring in a new browser imports the keys and joins the board.
  If that browser already joined, it asks before replacing its keys. The
  account menu shows a dot until the board's contracts are all in a backup
  made here. Tested against midnight-js's level store in
  `src/__tests__/backup.test.ts`.
- **Drafts** (`src/lib/drafts.ts`). What someone typed but didn't send survives a
  reload: posts, applications, and the answer to a solve that's half done. They're
  encrypted with a key made from the account's identity secret, so they open only
  after the passphrase, and they're removed once sent.
- **The wallet's account is watched** (`src/session.tsx`). If it changes, a dialog
  covers the page, and every wallet request checks it again.
- **A failed transaction is looked for on chain** (`landed` in `src/tx.tsx`,
  `src/midnight/landed.ts`) before the tray offers to send it again.
- **Fees up front** (`src/lib/fees.ts`): what each step cost on Preprod on
  2026-12-28. Steps that weren't measured there use a slightly higher guess.
- **Arbiters are named by a code** (`pbarb1.<id>.<key>`), from their board
  settings. The key goes on the last line of the public description, hidden when
  shown, so the contributor and the poster can both write to them.
- **Browsing without a wallet.** On Preview and the local devnet the board,
  bounty and work pages read straight from the network's public indexer
  (`src/midnight/read-only.ts`), with the actions replaced by a prompt to
  connect. Preprod and Mainnet indexers need a Blockfrost key, so there the
  wallet's indexer is still needed. The board card copies a link
  (`#/board/<network>/<code>`) that opens the board for anyone.
- **Notifications** (the bell in the top bar): what happened to the bounties
  this browser posted, applied for, works on or solved, newest first. The bell
  counts what's new since it was last opened; opening it marks them read. Chain events come from the
  indexer's history of each contract (spike Q14, `src/midnight/activity.ts`):
  each state is compared with the one before to name the bounty, then kept to
  this browser's bounties and worded for its role there. New applications and
  messages come from the inboxes and chats, decrypted here, so only this
  browser sees them. A state from an older contract version ends that
  contract's history there.
- **Chat for reviewed work** over public Nostr relays (spike Q15,
  `src/midnight/chat.ts`, `src/lib/relays.ts`, `src/components/chat.tsx`).
  Applying sends the encrypted application to the bounty's inbox, so it
  appears on the poster's page, and opens a private chat between the two.
  Messages are encrypted with a key only the poster and that applicant can
  compute, written to five relays and merged by event ID, and cached in the
  browser still encrypted. Reply and edit are messages too; only the author's
  edits count, and each message proves its author. Assigning someone remembers
  their contact key, so nobody else can pose as them. Pasting an application code still works when relays are down.
- **Solving takes two approvals** for answer and factor bounties: commit, wait
  about 15 minutes, submit, sending it again if it doesn't land (`commitTo` in `../ui/src/midnight/private-bounties-api.ts`).
  Otherwise the poster could read the answer on its way in and claim the reward.
  See `docs/security-audit-3.md`.
- **Commits, submissions and claims leave room in their cost limit**
  (`../contract/room.ts`), so nobody can stop them by adding entries to the
  board. It makes their fee higher. See `docs/security-audit-5.md`.
- **Boards are checked before joining** (`assertSafeBoard` in
  `../contract/deploy.ts`): the exact circuits, no upgrade key, and the starting
  state the constructor makes.
- **Local proving by default** (spike Q10), as in `../ui`. Wallet proving is
  one click away in setup and board settings, with the warning shown wherever it applies.
- **A forgotten passphrase can't be recovered**, only started over from
  (`src/midnight/key-store.ts`): it deletes that wallet account's keys from this
  browser and leaves other accounts' alone. midnight-js has no way to do this
  without the old passphrase, so it clears the store's own database layout;
  `src/__tests__/key-store.test.ts` fails if a release changes that.
- **No effects.** Anything from outside React (the clock, the URL, browser
  storage, the ledger stream, balance polls, the proof server check) is a small
  store read with `useSyncExternalStore` (`src/lib/store.ts`), so only the
  components that read a value rerender when it changes. Countdowns tick in
  their own component; the rest of the page uses a 10-second clock.
- **Fonts are self-hosted** (Fontsource), so the page makes no request to a
  font CDN.

## Not yet

Contributor profiles beyond what an application includes (and verified GitHub). Its store is separate from `../ui`'s: a different port is a
different origin, so keys made on one page don't show on the other.

## Run

It runs inside a checkout of midnight-examples on its Ledger 9 stack (npm, compiler 0.37.0,
Midnight.js 6). `app/` isn't covered by that repo's workspace globs, so add `"examples/*/app"` to
the root `package.json` workspaces there and run `npm install` (CI does the same). Then:

```bash
npm run compile -w @midnight-ntwrk/example-private-bounties     # contracts, with keys
cd examples/private-bounties && npm run proof:up                 # proof server 9.0.2
npm run dev -w @midnight-ntwrk/example-private-bounties-app     # http://localhost:5174
```

| Script | What it does |
|---|---|
| `dev` | copies ZK assets into `public/`, then runs Vite on port 5174 |
| `build` | copies ZK assets, typechecks, builds to `dist/` |
| `typecheck` | `tsc -b` |
| `test:unit` | vitest: the board logic, formatting, text cleaning, routes, the stores, the transaction tracker, and every template against its compiled contract: reviewed work (every pre-check against every circuit, application codes, the submitted link), factor and signed record (pre-checks against submit, a record issued in the app passing the signature check, decryption), and board codes |

## Verification

Typecheck, unit tests and the production bundle pass. With 1AM on Preprod
(2026-12-28), a verified answer went from post to paid, and reviewed work from
post to claimed. Refunds, rejections, arbiters, factor and signed-record
bounties haven't run with a wallet yet.
