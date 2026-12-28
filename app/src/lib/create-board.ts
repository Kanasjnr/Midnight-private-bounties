// Creating a board is two transactions. Each one's result is saved as soon as
// it lands, so a failure, or a closed tab, only repeats the part that didn't.

export const CREATE_STAGES = ["verified", "work"] as const;
export type CreateStage = (typeof CREATE_STAGES)[number];

/** What has landed so far: contract addresses. */
export type CreateProgress = { [K in CreateStage]?: string };
export type CreateSteps = { [K in CreateStage]: () => Promise<string> };

export function nextStage(p: CreateProgress): CreateStage | null {
  return CREATE_STAGES.find((s) => p[s] === undefined) ?? null;
}

/** Runs the stages `saved` doesn't have yet, in order. A failed one rejects, with everything before it already saved. */
export async function createBoard(saved: CreateProgress, steps: CreateSteps, save: (p: CreateProgress) => void): Promise<Required<CreateProgress>> {
  let p = saved;
  for (let s = nextStage(p); s; s = nextStage(p)) save((p = { ...p, [s]: await steps[s]() }));
  return p as Required<CreateProgress>;
}

/**
 * Progress saved by an older version is dropped: it names contracts that paid
 * in a test token, which this app can't open.
 */
export function parseProgress(raw: string | null): CreateProgress {
  try {
    const v = JSON.parse(raw ?? "{}") as Record<string, unknown>;
    const p: CreateProgress = {};
    if ("token" in v) return p;
    for (const k of CREATE_STAGES) if (typeof v[k] === "string" && /^[0-9a-f]{64}$/i.test(v[k])) p[k] = v[k];
    return p;
  } catch {
    return {};
  }
}
