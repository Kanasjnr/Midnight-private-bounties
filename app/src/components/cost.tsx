// What a step costs in network fees, and what would stop it, said before the
// button is pressed rather than after a proof has been made.
import { DEFAULT_PROOF_SERVER_URL } from "@/midnight/providers";
import { useMidnightProviders } from "@/providers/midnight-providers";
import { useProofServer } from "~/hooks/use-proof-server";
import { FAUCETS } from "~/lib/faucet";
import { covers, feeText, type Fee } from "~/lib/fees";
import { SPECK_PER_DUST, units } from "~/lib/format";
import { href } from "~/router";
import { useSession } from "~/session";

const link = "font-medium text-link hover:text-link-hover";

export function Cost({ fee }: { fee: Fee }) {
  const { dust, network } = useSession();
  const enough = covers(dust?.balance ?? null, fee);
  const faucet = FAUCETS[network];
  return (
    <div className="flex flex-col gap-1.5 text-[13px] text-muted">
      <span>
        Network fee: {feeText(fee)}
        {dust && `. You have ${units(dust.balance, SPECK_PER_DUST, 1)}`}.
      </span>
      {enough === false && (
        <span role="alert" className="text-warn">
          You may not have enough DUST for this. Your wallet makes it from the NIGHT you hold, so{" "}
          {faucet ? (
            <a href={faucet} target="_blank" rel="noreferrer" className={link}>
              get test NIGHT
            </a>
          ) : (
            "add NIGHT"
          )}{" "}
          or wait a little.
        </span>
      )}
      <HelperNote />
    </div>
  );
}

/** Shown only when this computer makes the proofs and nothing here can. */
export function HelperNote() {
  const { proving, setProving } = useMidnightProviders();
  const local = proving.mode === "local";
  const server = useProofServer(local ? proving.proofServerUrl : null);
  if (!local || server.status !== "unreachable") return null;
  return (
    <span role="alert" className="text-[13px] text-warn">
      The privacy helper isn't running, so this can't go through yet.{" "}
      <a href={href({ name: "settings" })} className={link}>
        Start it
      </a>
      , or{" "}
      <button type="button" className={link} onClick={() => setProving({ mode: "wallet", proofServerUrl: proving.proofServerUrl || DEFAULT_PROOF_SERVER_URL })}>
        let your wallet do it
      </button>
      , which lets the wallet see your answers and keys.
    </span>
  );
}
