import { toHex } from "@midnightntwrk/midnight-js-utils";
import { useSession } from "~/session";
import { short } from "~/lib/format";

/** Warns when a contract pays in a token that isn't this board's: anyone can make one and call it anything. */
export function OtherToken({ color }: { color: Uint8Array }) {
  const { colorHex } = useSession();
  const hex = toHex(color);
  if (hex === colorHex) return null;
  return (
    <p role="alert" className="m-0 rounded-lg border border-line bg-surface px-4 py-3 text-sm text-warn">
      {colorHex === null ? "Your board hasn't loaded, so this page can't confirm which token this pays in" : "This pays in a different token from your board's, and it may be worthless"}
      : <span className="font-mono">{short(hex, 8, 6)}</span>.
    </p>
  );
}
