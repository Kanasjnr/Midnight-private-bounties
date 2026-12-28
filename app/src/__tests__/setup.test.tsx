import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BoardView, CreatingView, ForgotView, NewPassphraseView, UnlockView, WalletView } from "~/components/setup-views";
import { createBoard, parseProgress, type CreateProgress, type CreateSteps } from "~/lib/create-board";
import { passphraseProblem, passphraseRules, suggestPassphrase } from "~/lib/passphrase";
import { setupStage, type SetupFacts } from "~/lib/setup-stage";
import { forgetReturn, returnTo } from "~/router";

afterEach(cleanup);
const [V, W] = ["bb".repeat(32), "cc".repeat(32)];

describe("creating a board", () => {
  const steps = (over: Partial<CreateSteps> = {}): CreateSteps => ({
    verified: vi.fn(async () => V),
    work: vi.fn(async () => W),
    ...over,
  });

  it("runs both parts in order and saves each one as it lands", async () => {
    const saves: CreateProgress[] = [];
    const s = steps();
    expect(await createBoard({}, s, (p) => saves.push(p))).toEqual({ verified: V, work: W });
    expect(saves).toEqual([{ verified: V }, { verified: V, work: W }]);
  });

  it("goes on from the part that failed, without repeating the others", async () => {
    let saved: CreateProgress = {};
    const save = (p: CreateProgress) => void (saved = p);
    await expect(createBoard(saved, steps({ work: () => Promise.reject(new Error("rejected in the wallet")) }), save)).rejects.toThrow("rejected in the wallet");
    expect(saved).toEqual({ verified: V });
    // Through storage, as after a reload.
    const again = steps();
    await createBoard(parseProgress(JSON.stringify(saved)), again, save);
    expect(again.verified).not.toHaveBeenCalled();
    expect(again.work).toHaveBeenCalledOnce();
    expect(saved).toEqual({ verified: V, work: W });
  });

  it("ignores saved progress it can't read", () => {
    expect(parseProgress(null)).toEqual({});
    expect(parseProgress("{nope")).toEqual({});
    expect(parseProgress('{"verified":"zz"}')).toEqual({});
    // Half-made boards from when rewards were a test token can't be finished in NIGHT.
    expect(parseProgress(JSON.stringify({ token: W, verified: V }))).toEqual({});
  });
});

describe("which setup screen", () => {
  const facts: SetupFacts = {
    connected: true, locked: false, hasKeys: true, providersReady: true, proofServer: "ready", dust: 5n,
    skipped: { helper: false, dust: false }, creating: false, boardPicked: false, joined: false,
  };
  const at = (f: Partial<SetupFacts>) => setupStage({ ...facts, ...f });

  it("takes a first-time visitor one step at a time", () => {
    expect(at({ connected: false, locked: true, hasKeys: null })).toBe("wallet");
    expect(at({ locked: true, hasKeys: null })).toBe("opening");
    expect(at({ locked: true, hasKeys: false })).toBe("new-passphrase");
    expect(at({ providersReady: false })).toBe("opening");
    expect(at({ proofServer: "unreachable" })).toBe("helper");
    expect(at({ dust: 0n })).toBe("dust");
    expect(at({})).toBe("board");
    expect(at({ creating: true })).toBe("creating");
    expect(at({ joined: true })).toBe("ready");
  });
  it("asks a returning visitor only for their passphrase", () => {
    expect(at({ locked: true, hasKeys: true })).toBe("unlock");
    expect(at({ boardPicked: true, joined: true })).toBe("ready");
  });
  it("skips choosing a board after an invite", () => expect(at({ boardPicked: true })).toBe("joining"));
  it("lets the helper and DUST wait", () => {
    expect(at({ proofServer: "unreachable", dust: 0n, skipped: { helper: true, dust: true }, joined: true })).toBe("ready");
    expect(at({ proofServer: "unneeded" })).toBe("board");
  });
  it("keeps a new board's progress on screen whatever else changes", () => expect(at({ creating: true, proofServer: "unreachable", dust: 0n })).toBe("creating"));
});

describe("going back after setup", () => {
  it("remembers the bounty someone was on, and nothing else", async () => {
    const { result, unmount } = await import("@testing-library/react").then((m) => import("~/router").then((r) => m.renderHook(() => r.useRoute())));
    const visit = async (h: string) => {
      window.location.hash = h;
      await vi.waitFor(() => expect(result.current).toEqual(expect.objectContaining({})));
      await new Promise((r) => setTimeout(r, 20));
    };
    window.scrollTo = vi.fn();
    const bounty = `#/b/${V}/${"12".repeat(32)}`;
    await visit("#/mine");
    await visit("#/setup");
    expect(returnTo()).toBeNull();
    await visit(bounty);
    await visit("#/setup");
    expect(returnTo()).toEqual({ name: "bounty", address: V, id: "12".repeat(32) });
    forgetReturn();
    expect(returnTo()).toBeNull();
    unmount();
  });
});

describe("passphrases", () => {
  it("suggests ones the store accepts, different each time", () => {
    const many = Array.from({ length: 200 }, suggestPassphrase);
    expect(many.every((p) => passphraseProblem(p) === null)).toBe(true);
    expect(new Set(many).size).toBe(200);
  });
  it("explains the store's rules", () => {
    const met = (p: string) => passphraseRules(p).every((r) => r.ok);
    expect(met("Tq7#mPz!vL2@wNx4")).toBe(true);
    for (const bad of ["Short1!", "alllowercaseletters", "Taaaa7#mPz!vL2@wNx", "Tq7#mPz!vL2@w1234", "Tq7#mPz!vL2@w4321"]) {
      expect(met(bad), bad).toBe(false);
      expect(passphraseProblem(bad), bad).not.toBeNull();
    }
  });
});

describe("setup screens", () => {
  it("won't go on until the passphrase is saved", async () => {
    const use = vi.fn();
    render(<NewPassphraseView onUse={use} />);
    const go = screen.getByRole("button", { name: "Continue" });
    expect(go).toBeDisabled();
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.click(go);
    expect(passphraseProblem(use.mock.calls[0]![0] as string)).toBeNull();
  });
  it("won't take a weak one of your own, even when it's saved", async () => {
    const use = vi.fn();
    render(<NewPassphraseView onUse={use} />);
    await userEvent.click(screen.getByRole("button", { name: "Write my own" }));
    await userEvent.click(screen.getByRole("checkbox"));
    await userEvent.type(screen.getByLabelText("Your passphrase"), "weak");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    await userEvent.clear(screen.getByLabelText("Your passphrase"));
    await userEvent.type(screen.getByLabelText("Your passphrase"), "Tq7#mPz!vL2@wNx4");
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(use).toHaveBeenCalledWith("Tq7#mPz!vL2@wNx4");
  });
  it("shows and hides what you typed, when choosing a passphrase", async () => {
    render(<NewPassphraseView onUse={vi.fn()} />);
    await userEvent.click(screen.getByRole("button", { name: "Write my own" }));
    const field = screen.getByLabelText("Your passphrase");
    expect(field).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: "Show the passphrase" }));
    expect(field).toHaveAttribute("type", "text");
    await userEvent.click(screen.getByRole("button", { name: "Hide the passphrase" }));
    expect(field).toHaveAttribute("type", "password");
  });
  it("keeps a wrong passphrase in the field to correct, and drops the error once it changes", async () => {
    const unlock = vi.fn();
    const Page = ({ error }: { error: string | null }) => {
      const [v, setV] = useState("Tq7#mPz!vL2@wNx5");
      return <UnlockView value={v} onValue={setV} onUnlock={unlock} error={error} onForgot={vi.fn()} />;
    };
    render(<Page error="That passphrase doesn't open it" />);
    const field = screen.getByLabelText("Passphrase");
    expect(field).toHaveValue("Tq7#mPz!vL2@wNx5");
    expect(field).toBeInvalid();
    await userEvent.type(field, "{Backspace}4");
    expect(screen.queryByText(/doesn't open it/)).toBeNull();
    // Showing it must not submit the form.
    await userEvent.click(screen.getByRole("button", { name: "Show the passphrase" }));
    expect(unlock).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Unlock" }));
    expect(unlock).toHaveBeenCalledWith("Tq7#mPz!vL2@wNx4");
  });
  it("clears keys only after the words are typed", async () => {
    const clear = vi.fn();
    render(<ForgotView onBack={vi.fn()} onClear={clear} clearing={false} error={null} />);
    const button = screen.getByRole("button", { name: "Clear keys and start over" });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/to confirm/), "Start over");
    await userEvent.click(button);
    expect(clear).toHaveBeenCalledOnce();
  });
  it("says where to get a wallet when there isn't one", () => {
    render(<WalletView wallets={[]} selected={null} onSelect={vi.fn()} onConnect={vi.fn()} connecting={false} error={null} network="preview" networks={["preview"]} onNetwork={vi.fn()} />);
    expect(screen.getByRole("link", { name: "Get 1AM" })).toHaveAttribute("href", "https://1am.xyz");
  });
  it("shows what's wrong with an invite", async () => {
    render(<BoardView onJoin={() => "That invite is for Preprod"} joining={false} onCreate={vi.fn()} canCreate noDust={false} lowDust={false} error={null} />);
    await userEvent.type(screen.getByLabelText("Invite link or code"), "x");
    await userEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(screen.getByRole("alert")).toHaveTextContent("That invite is for Preprod");
  });
  it("offers to go on with a board that stopped part way", async () => {
    const start = vi.fn();
    render(<CreatingView progress={{ verified: V }} running={null} error="Rejected in the wallet" wallet="1AM" ready onStart={start} onCancel={vi.fn()} />);
    expect(screen.getByText("Verified answers")).toHaveTextContent("(done)");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(start).toHaveBeenCalledOnce();
  });
});
