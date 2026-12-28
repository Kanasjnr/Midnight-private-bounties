// Looks on chain for a post that was sent but not seen to land. A post's ID
// comes from its salt, so the same salt finds it.
import { contractStateData } from "@/midnight/providers";
import { ledger, pureCircuits } from "@/midnight/contract";
import { readPrivateState } from "@/midnight/private-bounties-api";
import { readTemplateState, TEMPLATES, type Template, type TemplateProviders } from "~/midnight/verified-api";
import { landedWork, workIdFor, type WorkProviders } from "~/midnight/work-api";
import { toHex } from "@midnightntwrk/midnight-js-utils";

type AnswerProviders = Parameters<typeof readPrivateState>[0];
export interface Posted {
  id: Uint8Array;
}

const NO_STATE = "The indexer has no state for this contract.";

export async function postedAnswer(providers: AnswerProviders, address: string, salt: Uint8Array): Promise<Posted | null> {
  const [ps, latest] = await Promise.all([readPrivateState(providers, address), providers.publicDataProvider.queryContractState(address)]);
  if (!ps || latest === null) throw new Error(NO_STATE);
  const id = pureCircuits.bountyIdFor(salt, ps.sk);
  return ledger(contractStateData(latest)).bounties.member(id) ? { id } : null;
}

export async function postedTemplate(t: Template, providers: TemplateProviders, address: string, salt: Uint8Array): Promise<Posted | null> {
  const [ps, latest] = await Promise.all([readTemplateState(providers, address), providers.publicDataProvider.queryContractState(address)]);
  if (!ps || latest === null) throw new Error(NO_STATE);
  const id = pureCircuits.bountyIdFor(salt, ps.sk);
  return TEMPLATES[t].ledger(contractStateData(latest)).bounties.member(id) ? { id } : null;
}

export async function postedWork(providers: WorkProviders, address: string, salt: Uint8Array): Promise<Posted | null> {
  const id = await workIdFor(providers, address, salt);
  if (!id) throw new Error(NO_STATE);
  return (await landedWork(providers, address, toHex(id), () => true)) ? { id } : null;
}
