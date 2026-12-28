import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { committedAt, HalfDone } from "~/components/half-done";
import { Tray } from "~/components/tray";
import { TxProvider, useTx } from "~/tx";

vi.mock("@/providers/midnight-providers", () => ({ useMidnightProviders: () => ({ proving: { mode: "local" } }) }));

describe("a solve that's half done", () => {
  it("finds this bounty's time among the marks, and skips damaged ones", () => {
    const marks = new Set(["aa:100", "bb:200", "cc", "dd:x"]);
    expect(committedAt(marks, "bb")).toBe(200n);
    for (const id of ["cc", "dd", "ee"]) expect(committedAt(marks, id)).toBeNull();
  });

  it("says when to finish, then to finish now", () => {
    const { rerender } = render(<HalfDone at={1_000n} now={420n} answer="Type the same answer again" />);
    expect(screen.getByRole("status")).toHaveTextContent(/finish from \d\d:\d\d, in 10m/);
    rerender(<HalfDone at={1_000n} now={1_020n} answer="Type the same answer again" />);
    expect(screen.getByRole("status")).toHaveTextContent("Finish submitting it now");
  });

  it("counts down in the tray, and the browser asks before a reload until it's over", async () => {
    let finish!: () => void;
    let tx!: ReturnType<typeof useTx>;
    const Grab = () => ((tx = useTx()), null);
    render(<TxProvider><Grab /><Tray /></TxProvider>);
    const blocked = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(blocked()).toBe(false);
    let done!: Promise<void>;
    act(() => void (done = tx.track("Submitting answer", "Test", () => new Promise<void>((r) => (finish = r)))));
    act(() => tx.report("waiting", Date.now() + 125_000));
    expect(screen.getByText(/Next approval at \d\d:\d\d/)).toHaveTextContent(/2:0\d$/);
    expect(blocked()).toBe(true);
    act(() => tx.report("proving"));
    expect(screen.queryByText(/Next approval/)).toBeNull();
    await act(async () => (finish(), await done));
    expect(blocked()).toBe(false);
  });
});
