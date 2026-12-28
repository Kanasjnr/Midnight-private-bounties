// What someone has typed but not sent: post forms, applications, and the
// answer to a solve that takes 15 minutes. A reload, or a look at another
// page, used to lose it.
//
// Kept in localStorage, encrypted with a key made from the account's identity
// secret, which itself opens only with the passphrase. So an answer on disk is
// as private as the keys are.
import { storage } from "@/lib/storage";
import { useStore, type Store } from "~/lib/store";

export type Fields = Record<string, string>;

const enc = new TextEncoder();
const PREFIX = "private-bounties-app:draft:";

async function keyFrom(sk: Uint8Array): Promise<CryptoKey> {
  const label = enc.encode("pb:draft");
  const material = new Uint8Array(label.length + sk.length);
  material.set(label);
  material.set(sk, label.length);
  return crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", material), "AES-GCM", false, ["encrypt", "decrypt"]);
}

const b64 = (u: Uint8Array) => btoa(Array.from(u, (b) => String.fromCharCode(b)).join(""));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** `name` is bound in, so a draft can't be moved to another place. */
export async function sealFields(sk: Uint8Array, name: string, fields: Fields): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(name) }, await keyFrom(sk), enc.encode(JSON.stringify(fields)));
  return `${b64(iv)}.${b64(new Uint8Array(ct))}`;
}

/** The fields, or null when it was sealed with another key, or changed. */
export async function openFields(sk: Uint8Array, name: string, text: string): Promise<Fields | null> {
  try {
    const [iv, ct] = text.split(".");
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv!), additionalData: enc.encode(name) }, await keyFrom(sk), unb64(ct!));
    const v = JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string"));
  } catch {
    return null;
  }
}

export interface Draft {
  store: Store<Fields>;
  set: (change: Fields) => void;
  clear: () => void;
  /** Resolves once what was typed so far is on disk. */
  saved: () => Promise<void>;
}

const drafts = new Map<string, Draft>();

/** One draft, shared by everything that reads it. Without a secret yet, it lives in memory only. */
export function draftFor(name: string, sk: Uint8Array | null): Draft {
  const id = `${name}:${sk ? "kept" : "memory"}`;
  const known = drafts.get(id);
  if (known) return known;
  let fields: Fields = {};
  const listeners = new Set<() => void>();
  const publish = (next: Fields) => {
    fields = next;
    for (const l of listeners) l();
  };
  // One write at a time, so an older one can't finish last.
  let queue: Promise<void> = Promise.resolve();
  const save = () => {
    if (!sk) return;
    queue = queue
      .then(async () => {
        if (Object.keys(fields).length === 0) storage.remove(PREFIX + name);
        else storage.set(PREFIX + name, await sealFields(sk, name, fields));
      })
      .catch(() => {});
  };
  let cleared = false;
  const onDisk = sk ? storage.get(PREFIX + name) : null;
  if (sk && onDisk) {
    queue = openFields(sk, name, onDisk).then((old) => {
      // Whatever was typed while it was being opened is newer.
      if (old && !cleared) publish({ ...old, ...fields });
    });
  }
  const draft: Draft = {
    store: {
      get: () => fields,
      subscribe: (l) => {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    },
    set: (change) => {
      publish({ ...fields, ...change });
      save();
    },
    clear: () => {
      cleared = true;
      publish({});
      save();
    },
    saved: () => queue,
  };
  drafts.set(id, draft);
  return draft;
}

export function useFields(draft: Draft): Fields {
  return useStore(draft.store);
}

/** One field of a draft, used like useState. */
export function useDraftField(draft: Draft, field: string, initial: string): [string, (v: string) => void] {
  const fields = useFields(draft);
  return [fields[field] ?? initial, (v) => draft.set({ [field]: v })];
}
