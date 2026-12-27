// @vitest-environment node
//
// The assigned contributor's pseudonym is public, so a stranger can send an
// application under it. It must not replace the real contributor's (third audit).
import { toHex } from "@midnightntwrk/midnight-js-utils";
import { expect, it, vi } from "vitest";
import { generateSecretKey } from "nostr-tools/pure";

const relay = vi.hoisted(() => ({ events: [] as unknown[], changed: () => {} }));
vi.mock("~/lib/relays", () => ({
  tagStore: () => ({ get: () => relay.events, subscribe: (l: () => void) => ((relay.changed = l), () => {}) }),
  send: vi.fn(),
}));

import { posterKeyFor } from "../../../contract/keys.js";
import { randomScalar } from "../../../contract/witnesses.js";
import { newPrivateState } from "@/midnight/private-bounties-api";
import { contactId, inboxStore, pinFor, whoIs, type Inbound } from "~/components/chat";
import { applicationEvent, contactKey, inboxTag, publicKeyOf } from "~/midnight/chat";
import { contributorPseudonym, makeApplication, type WorkLedger, type WorkView } from "~/midnight/work-api";

it("keeps the contributor's entry when somebody else writes under their pseudonym", async () => {
  const address = "ab".repeat(32);
  const id = new Uint8Array(32).fill(7);
  const poster = newPrivateState();
  const worker = newPrivateState();
  const posterPk = publicKeyOf(await posterKeyFor(poster.posterSeed!, address, id));
  const v = { id, idHex: "07".repeat(32) } as WorkView;
  const pseudonym = contributorPseudonym(address, id, worker.sk);
  const tag = await inboxTag(address, id);
  const apply = async (contact: bigint) =>
    applicationEvent(tag, await makeApplication(v, posterPk, { pseudonym, plan: "plan", name: "", links: [] }, contact), generateSecretKey());

  const real = await contactKey(worker.sk, address, id);
  relay.events = [await apply(real)];
  const store = inboxStore(tag, { works: { lookup: () => ({ posterPk }) } } as unknown as WorkLedger, address, v, poster.posterSeed!);
  store.subscribe(() => {});
  await vi.waitFor(() => expect(store.get()).toHaveLength(1));

  relay.events = [...relay.events, await apply(randomScalar())];
  relay.changed();
  await vi.waitFor(() => expect(store.get()).toHaveLength(2));
  expect(store.get()!.map((a) => contactId(a.contact))).toContain(contactId(publicKeyOf(real)));
});

it("goes by the key remembered when the contributor was assigned", () => {
  const entry = (byte: number): Inbound => ({ pseudonym: new Uint8Array(32).fill(byte), contact: publicKeyOf(randomScalar()) }) as Inbound;
  const [ada, stranger, next] = [entry(1), entry(1), entry(2)];
  const all = [ada!, stranger!, next!];
  const assigned = toHex(ada!.pseudonym);
  const pin = pinFor(ada!);
  expect(all.map((a) => whoIs(a, all, assigned, pin))).toEqual(["contributor", "impostor", "other"]);
  expect(all.map((a) => whoIs(a, all, assigned, null))).toEqual(["unsure", "unsure", "other"]);
  // Reassigned: the old key says nothing about the new contributor.
  expect(whoIs(next!, all, toHex(next!.pseudonym), pin)).toBe("contributor");
});
