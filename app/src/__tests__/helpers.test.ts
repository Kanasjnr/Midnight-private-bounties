import { beforeEach, describe, expect, it } from "vitest";
import { Status } from "@/midnight/private-bounties-api";
import { calendarFile } from "~/lib/calendar";
import { answerMoments } from "~/lib/deadlines";
import { draftFor, openFields, sealFields } from "~/lib/drafts";
import { covers, feeSpeck, feeText } from "~/lib/fees";
import { friendlyError, SWITCHED } from "~/lib/friendly";
import { mineGroup, type BoardItem } from "~/lib/items";
import { webLink } from "~/lib/links";
import { inviteLink, NAME_MAX, nameFrom, parseInvite } from "~/lib/board-code";
import { answerProgress } from "~/lib/progress";
import { arbiterInvite, KEY_LINE_LENGTH, parseArbiterInvite, splitArbiterKey, withArbiterKey } from "~/midnight/work-api";
import { arbiterKey, publicKeyOf } from "~/midnight/chat";

const V = "ab".repeat(32);
const SK = new Uint8Array(32).fill(7);

describe("drafts", () => {
  beforeEach(() => localStorage.clear());
  it("open only with the same key, in the same place", async () => {
    const sealed = await sealFields(SK, "solve:1", { answer: "Violet-Kestrel" });
    expect(sealed).not.toContain("Violet");
    expect(await openFields(SK, "solve:1", sealed)).toEqual({ answer: "Violet-Kestrel" });
    expect(await openFields(new Uint8Array(32).fill(8), "solve:1", sealed)).toBeNull();
    expect(await openFields(SK, "solve:2", sealed)).toBeNull();
    expect(await openFields(SK, "solve:1", "junk")).toBeNull();
  });
  it("never write what was typed in the clear, and leave nothing once cleared", async () => {
    const d = draftFor("t:clear", SK);
    d.set({ answer: "Violet-Kestrel" });
    await d.saved();
    expect(localStorage.length).toBe(1);
    expect(JSON.stringify({ ...localStorage })).not.toContain("Violet");
    d.clear();
    await d.saved();
    expect(localStorage.length).toBe(0);
    expect(d.store.get()).toEqual({});
  });
  it("stay in memory before the passphrase", async () => {
    const d = draftFor("t:memory", null);
    d.set({ answer: "Violet" });
    await d.saved();
    expect(localStorage.length).toBe(0);
  });
});

describe("fees", () => {
  it("are worded in DUST and compared in SPECK", () => {
    expect(feeText("board")).toBe("about 18 DUST");
    expect(feeText("approve")).toBe("about 0.3 DUST");
    expect(covers(null, "post")).toBeNull();
    expect(covers(feeSpeck("post"), "post")).toBe(true);
    expect(covers(feeSpeck("post") - 1n, "post")).toBe(false);
  });
});

describe("failures in plain words", () => {
  it("say what to do, and leave what they don't know alone", () => {
    expect(friendlyError("Your wallet didn't go ahead: User rejected the request", "wallet")).toBe("You said no in your wallet.");
    expect(friendlyError("Your wallet didn't go ahead: Insufficient Funds: could not balance dust", "wallet")).toContain("DUST");
    expect(friendlyError("1010: Invalid Transaction: Custom error: 194", "sending")).toBe("The network refused the transaction.");
    expect(friendlyError("The proof couldn't be made: Failed to fetch", "proving")).toContain("privacy helper");
    expect(friendlyError(`Your wallet didn't go ahead: ${SWITCHED}`, "wallet")).toBe(SWITCHED);
    expect(friendlyError("failed assert: Bounty is not open", "preparing")).toBe("failed assert: Bounty is not open");
  });
});

describe("a board's name in an invite", () => {
  it("survives the link, and is optional", () => {
    const named = parseInvite(inviteLink("preview", V, "Docs & bounties / 1"), "preview");
    expect(named).toMatchObject({ name: "Docs & bounties / 1", code: { verified: V } });
    expect(parseInvite(inviteLink("preview", V), "preview")).not.toHaveProperty("name");
  });
  it("is cut short and never breaks the link", () => {
    expect(nameFrom("x".repeat(200))).toHaveLength(NAME_MAX);
    expect(nameFrom("%E0%A4%A")).toBeNull();
  });
});

describe("a delivered link", () => {
  it("has to be a web address", () => {
    expect(webLink("https://example.org/a")).toBe("https://example.org/a");
    for (const bad of ["not a link", "javascript:alert(1)", "example.org", ""]) expect(webLink(bad)).toBeNull();
  });
});

describe("an arbiter's code", () => {
  const code = async () => ({ id: new Uint8Array(32).fill(9), key: publicKeyOf(await arbiterKey(SK, V)) });
  it("gives back the ID and the key", async () => {
    const c = await code();
    expect(parseArbiterInvite(` ${arbiterInvite(c)} `)).toEqual(c);
  });
  it("is refused when it isn't one, so nobody posts with an arbiter they can't reach", async () => {
    for (const bad of ["", "ab".repeat(32), "pbarb1.x.y", arbiterInvite(await code()).slice(0, -3)]) expect(parseArbiterInvite(bad)).toBeNull();
  });
  it("travels in the description without showing there", async () => {
    const { key } = await code();
    const stored = withArbiterKey("Line one\nLine two", key);
    expect([...stored].length).toBe([..."Line one\nLine two"].length + KEY_LINE_LENGTH);
    expect(splitArbiterKey(stored)).toEqual({ details: "Line one\nLine two", key });
    expect(splitArbiterKey("Just text")).toEqual({ details: "Just text", key: null });
  });
});

describe("a calendar file", () => {
  it("escapes text and folds long lines", () => {
    const f = calendarFile({ id: "x", title: "A, b; c\nd", at: 1_800_000_000n, url: `https://example.org/${"y".repeat(200)}`, now: 1_700_000_000n });
    expect(f).toContain("SUMMARY:A\\, b\\; c\\nd");
    expect(f).toContain("DTSTART:20270115T080000Z");
    for (const line of f.split("\r\n")) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });
});

describe("where a bounty stands", () => {
  const b = { status: Status.OPEN, mine: false, deadline: 1_000n, read: false, readyAt: null };
  it("follows a solver through both approvals", () => {
    expect(answerProgress(b, 0n)).toMatchObject({ at: 0, yours: true });
    expect(answerProgress({ ...b, readyAt: 50n }, 0n)).toMatchObject({ at: 2, yours: false });
    expect(answerProgress({ ...b, readyAt: 50n }, 50n)).toMatchObject({ at: 3, yours: true });
    expect(answerProgress({ ...b, readyAt: 50n }, 1_000n).turn).toBe("It ended without a right answer");
  });
  it("tells the poster when the answer is there to read", () => {
    expect(answerProgress({ ...b, mine: true, status: Status.SOLVED }, 0n)).toMatchObject({ yours: true, turn: "Your turn: read the answer" });
  });
  it("puts a finished wait in the bell, only while it can be sent", () => {
    const m = { idHex: "1", title: "T", mine: false, open: true, deadline: 1_000n, readyAt: 50n };
    expect(answerMoments(m, 49n)).toEqual([]);
    expect(answerMoments(m, 50n)).toHaveLength(1);
    expect(answerMoments(m, 1_000n)).toEqual([]);
  });
});

describe("My bounties", () => {
  const row = (r: Partial<BoardItem>) =>
    mineGroup({ needs: null, mine: false, working: false, applied: false, arbiter: false, halfDone: false, earnedHere: false, escrowed: true, active: true, takenByOther: false, ...r } as BoardItem);
  it("sorts by whose move it is", () => {
    expect(row({})).toBeNull();
    expect(row({ arbiter: true, needs: "overturn" })).toBe("turn");
    expect(row({ mine: true })).toBe("waiting");
    expect(row({ applied: true })).toBe("waiting");
    expect(row({ applied: true, takenByOther: true })).toBe("finished");
    expect(row({ halfDone: true, active: false })).toBe("finished");
    expect(row({ mine: true, escrowed: false })).toBe("finished");
  });
});
