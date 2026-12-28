import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "~/session";

const { session, remembered } = vi.hoisted(() => ({ session: {} as Partial<Session>, remembered: new Map<string, string>() }));
vi.mock("~/session", () => ({ useSession: () => session, rememberPayment: (id: string, to: string) => remembered.set(id, to) }));
vi.mock("@/providers/midnight-providers", () => ({ useMidnightProviders: () => ({ proving: { mode: "wallet", proofServerUrl: "" }, setProving: () => {} }) }));
import { Paid, Refund, RewardField, usePayout } from "~/components/money";

const NIGHT = 1_000_000n;
const WALLET = "mn_addr_preview1qqqqqqqqqqqqqqqqqqqqqqqqwxyz";
beforeEach(() => {
  remembered.clear();
  Object.assign(session, {
    nightBalance: 1_000n * NIGHT,
    network: "preview",
    deployment: { busy: null } as Session["deployment"],
    run: vi.fn(async (_l: string, _s: string, fn: () => Promise<unknown>) => fn()) as unknown as Session["run"],
    payTo: async () => ({ bytes: new Uint8Array(32).fill(7) }),
    addressText: () => WALLET,
    paidTo: (id: string) => remembered.get(id) ?? null,
  } satisfies Partial<Session>);
});
afterEach(cleanup);

describe("the reward field", () => {
  const show = (value: string) => render(<RewardField value={value} onChange={vi.fn()} min={10n * NIGHT} />);
  it("shows the wallet's NIGHT and the board's minimum", () => {
    show("100");
    expect(screen.getByText(/You hold 1,000 NIGHT/)).toHaveTextContent("At least 10.");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("sends someone without enough to the faucet, except on Mainnet", () => {
    show("1001");
    expect(screen.getByRole("alert")).toHaveTextContent("You don't have enough NIGHT");
    expect(screen.getByRole("link", { name: "Get test NIGHT" })).toHaveAttribute("href", "https://midnight-tmnight-preview.nethermind.dev/");
    cleanup();
    session.network = "mainnet";
    show("1001");
    expect(screen.queryByRole("link")).toBeNull();
  });
  it("warns before a post that empties the wallet", () => {
    show("1000");
    expect(screen.getByRole("alert")).toHaveTextContent("leaves almost no NIGHT");
  });
});

describe("the refund", () => {
  const show = (mine: boolean, disabled = false) => {
    const onRefund = vi.fn(async () => {});
    render(<Refund reward={75n * NIGHT} refundTo={new Uint8Array(32)} mine={mine} title="T" disabled={disabled} onRefund={onRefund} />);
    return onRefund;
  };
  it("says where the money goes, and sends it", async () => {
    const onRefund = show(true);
    expect(screen.getByText(/the wallet you posted from/)).toHaveTextContent("sends it only to");
    await userEvent.click(screen.getByRole("button", { name: "Refund 75 NIGHT" }));
    expect(onRefund).toHaveBeenCalledOnce();
  });
  it("lets a visitor send it back to the poster", () => {
    show(false);
    expect(screen.getByText(/the wallet it was posted from/)).toHaveTextContent("Anyone can send it");
  });
  it("stays off until the contract would allow it", () => {
    show(true, true);
    expect(screen.getByRole("button", { name: "Refund 75 NIGHT" })).toBeDisabled();
  });
});

describe("a payout", () => {
  function Claim({ call }: { call: () => Promise<unknown> }) {
    const payout = usePayout();
    return <button onClick={() => void payout("ab", call).catch(() => {})}>claim</button>;
  }
  it("remembers which wallet was paid, only once it went through", async () => {
    const call = vi.fn(async () => {});
    call.mockRejectedValueOnce(new Error("rejected"));
    render(<Claim call={call} />);
    await userEvent.click(screen.getByText("claim"));
    expect(remembered.size).toBe(0);
    await userEvent.click(screen.getByText("claim"));
    expect(call).toHaveBeenLastCalledWith({ bytes: new Uint8Array(32).fill(7) });
    expect(remembered.get("ab")).toBe(WALLET);
    render(<Paid title="You solved it" idHex="ab" reward={100n * NIGHT} />);
    expect(screen.getByText("You solved it").parentElement).toHaveTextContent("+100 NIGHTSent to your wallet. mn_addr_preview1…");
  });
  it("doesn't call the contract when the wallet switched accounts", async () => {
    session.payTo = () => Promise.reject(new Error("Your wallet switched accounts."));
    const call = vi.fn(async () => {});
    render(<Claim call={call} />);
    await userEvent.click(screen.getByText("claim"));
    expect(call).not.toHaveBeenCalled();
  });
});
