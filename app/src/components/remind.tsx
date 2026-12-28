import { CalendarPlus } from "lucide-react";
import { saveCalendar } from "~/lib/calendar";
import { useSession } from "~/session";

/** Saves a deadline as a calendar file. `at` is in seconds. */
export function Remind({ id, title, at }: { id: string; title: string; at: bigint }) {
  const { now } = useSession();
  if (at <= now) return null;
  return (
    <button type="button" onClick={() => saveCalendar({ id, title, at, url: window.location.href, now })} className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-link hover:text-link-hover">
      <CalendarPlus aria-hidden="true" className="size-4" />
      Add to my calendar
    </button>
  );
}
