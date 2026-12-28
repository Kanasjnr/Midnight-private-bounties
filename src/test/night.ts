// NIGHT helpers for the network tests.
import { firstValueFrom } from 'rxjs';
import { encodeUserAddress } from '@midnightntwrk/midnight-js-protocol/v9/compact-runtime';
import type { MidnightWalletProvider } from '../wallet.js';

/** NIGHT's token type: nativeToken() in Compact. */
const NIGHT = '00'.repeat(32);
/** 1 NIGHT, in the unit contracts and wallets count in. */
export const STAR = 1_000_000n;

/** The wallet's NIGHT address, in the form circuits take. */
export const addressOf = (wallet: MidnightWalletProvider) => ({ bytes: encodeUserAddress(wallet.unshieldedKeystore.getAddress()) });

/** The wallet's NIGHT right now, in STAR. */
export async function nightBalance(wallet: MidnightWalletProvider): Promise<bigint> {
  const state = await firstValueFrom(wallet.wallet.state());
  return (state.unshielded.balances as Record<string, bigint>)[NIGHT] ?? 0n;
}

/**
 * All the NIGHT the wallet owns, with what it has set aside for a transaction
 * it hasn't seen succeed. A coin leaves this only once it's spent on chain.
 */
export async function nightOwned(wallet: MidnightWalletProvider): Promise<bigint> {
  const { unshielded } = await firstValueFrom(wallet.wallet.state());
  return unshielded.totalCoins.reduce((sum, { utxo }) => (utxo.type === NIGHT ? sum + utxo.value : sum), 0n);
}

/** The wallet's NIGHT once it reaches exactly `want`, or the last value seen when time runs out. */
export async function settledNight(wallet: MidnightWalletProvider, want: bigint, timeoutMs = 180_000): Promise<bigint> {
  const end = Date.now() + timeoutMs;
  let last = await nightBalance(wallet);
  while (last !== want && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 1_000));
    last = await nightBalance(wallet);
  }
  return last;
}
