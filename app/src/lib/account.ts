// Where one wallet account's marks are kept. Several accounts can share a
// browser, and what one did isn't true of another: a mark kept for the whole
// browser told a second account its keys were backed up when they weren't.

/** Names a mark for this account on this network. */
export const accountMarks = (network: string, account: string | null) => (name: string) => `private-bounties-app:${name}:${network}:${account ?? "none"}`;

/** Which contracts' keys this account has backed up, and when. */
export function backupMarks(network: string, account: string | null): { set: string; at: string } {
  const mark = accountMarks(network, account);
  return { set: mark("backed-up"), at: mark("backed-up-at") };
}
