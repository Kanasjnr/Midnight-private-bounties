# Private payout

The first design of this project, kept as an example: the same four bounty contracts, with rewards in a **shielded
token** instead of NIGHT. Nobody reading the chain can tell which wallet posted a bounty or got paid.

The app doesn't use these. It pays in NIGHT, from the contracts in `../contract`, because people expect to pay with
what's already in their wallet. The price is that NIGHT payments are public. Compare the two:

| | `../contract` | `private-payout/contract` |
|---|---|---|
| Reward | NIGHT, from the wallet that posts | A shielded token, which has to be minted or bought first |
| Who can see the wallets | Everyone | Nobody |
| How it's held | One balance, with each bounty's amount recorded | One shielded coin per bounty |
| How a payout stays private | It doesn't | The solver brings a fresh coin, worth zero, and it's merged first, so the payout's nonce can't be worked out |
| Refund | Anyone can send it, to the wallet saved at post time | Only the poster, with a fresh coin of their own |

`escrow.compact` holds the coin handling. The rest of the modules (key exchange, encryption, deadlines, commitments) are
shared with `../contract`. [ARCHITECTURE.md](../ARCHITECTURE.md), section 9, explains why the merge order matters.

## Run the tests

From the package root:

```bash
npm run compile:private-payout   # no proving keys: the tests run in memory
npm run test:sim -- private-payout
```

The network tests, with real proofs, last passed on Preview on 2026-12-28, at commit `115d387`
([run](https://github.com/Kanasjnr/Midnight-private-bounties/actions/runs/52179778210)). They were removed when the main
contracts moved to NIGHT; they and their coin helpers are in the history at that commit.
