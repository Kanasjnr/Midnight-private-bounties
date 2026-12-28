// Browser alerts for things that have a deadline, while the app is open in a
// tab nobody is looking at. Off until the user turns them on. With the app
// closed nothing can alert them, which is what the calendar file is for.
import { storage } from "@/lib/storage";

const ON = "private-bounties-app:alerts";

const supported = () => typeof Notification !== "undefined";

export type AlertState = "on" | "off" | "blocked" | "unsupported";
export function alertState(): AlertState {
  if (!supported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && storage.get(ON) === "1" ? "on" : "off";
}

/** Asks the browser, which shows its own prompt. */
export async function turnAlerts(on: boolean): Promise<AlertState> {
  if (!supported()) return "unsupported";
  if (on && Notification.permission !== "granted") await Notification.requestPermission();
  storage.set(ON, on ? "1" : "0");
  since = Date.now();
  return alertState();
}

/** Shows an alert, unless the user is already looking at the page. */
export function alertUser(title: string, body: string, href?: string): void {
  if (typeof document === "undefined" || alertState() !== "on" || document.visibilityState === "visible") return;
  try {
    // The same tag in two tabs shows once.
    const n = new Notification(title, { body, tag: `${title}:${body}` });
    n.onclick = () => {
      window.focus();
      if (href) window.location.hash = href;
      n.close();
    };
  } catch {
    // Some browsers allow these only from a service worker.
  }
}

/** Nothing from before the page opened: that's what the bell is for. */
let since = Date.now();
const told = new Set<string>();

/** Alerts once for each event that came up since the page opened. At most three at a time. */
export function alertNew(events: { key: string; at: number; text: string; detail: string; href: string }[]): void {
  const fresh = events.filter((e) => e.at >= since && !told.has(e.key));
  for (const e of fresh) told.add(e.key);
  for (const e of fresh.slice(0, 3)) alertUser(e.text, e.detail, e.href);
}
