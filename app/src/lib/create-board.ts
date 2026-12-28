// Creating a board is four transactions. Each one's result is saved as soon as
// it lands, so a failure, or a closed tab, only repeats the part that didn't.

export const CREATE_STAGES = ["token", "verified", "work", "minted"] as const;
export type CreateStage = (typeof CREATE_STAGES)[number];

/** What has landed so far: contract addresses, then whether the first tokens were minted. */
export interface CreateProgress {
  token?: string;
  verified?: string;
  work?: string;
  minted?: true;
}

export interface CreateSteps {
  token: () => Promise<string>;
  verified: (token: string) => Promise<string>;
  work: (token: string) => Promise<string>;
  minted: (token: string) => Promise<void>;
}

export function nextStage(p: CreateProgress): CreateStage | null {
  return CREATE_STAGES.find((s) => p[s] === undefined) ?? null;
}

/** Runs the stages `saved` doesn't have yet, in order. A failed one rejects, with everything before it already saved. */
export async function createBoard(saved: CreateProgress, steps: CreateSteps, save: (p: CreateProgress) => void): Promise<Required<CreateProgress>> {
  let p = saved;
  const done = (change: CreateProgress) => save((p = { ...p, ...change }));
  if (!p.token) done({ token: await steps.token() });
  if (!p.verified) done({ verified: await steps.verified(p.token!) });
  if (!p.work) done({ work: await steps.work(p.token!) });
  if (!p.minted) {
    await steps.minted(p.token!);
    done({ minted: true });
  }
  return p as Required<CreateProgress>;
}

export function parseProgress(raw: string | null): CreateProgress {
  try {
    const v = JSON.parse(raw ?? "{}") as Record<string, unknown>;
    const p: CreateProgress = {};
    for (const k of ["token", "verified", "work"] as const) if (typeof v[k] === "string" && /^[0-9a-f]{64}$/i.test(v[k])) p[k] = v[k];
    if (v.minted === true) p.minted = true;
    return p;
  } catch {
    return {};
  }
}
