// A deadline as a calendar file, for reminders when the app is closed. Made
// and downloaded here: no calendar service is contacted.

/** Commas, semicolons, backslashes and newlines are special in iCalendar text (RFC 5545, 3.3.11). */
const text = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
const stamp = (seconds: bigint) => new Date(Number(seconds) * 1000).toISOString().replace(/[-:]|\.\d{3}/g, "");
/** Lines over 75 bytes are folded. By character, kept well under, so multi-byte ones fit. */
const fold = (line: string) => [...line].reduce((out, c, i) => out + (i > 0 && i % 36 === 0 ? "\r\n " : "") + c, "");

/** An event at `at`, with alarms a day and an hour before. */
export function calendarFile(e: { id: string; title: string; at: bigint; url: string; now: bigint }): string {
  const alarm = (before: string) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${text(e.title)}`, `TRIGGER:-${before}`, "END:VALARM"];
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Private Bounties//EN",
    "BEGIN:VEVENT",
    `UID:${e.id}-${e.at}@private-bounties`,
    `DTSTAMP:${stamp(e.now)}`,
    `DTSTART:${stamp(e.at)}`,
    `DTEND:${stamp(e.at)}`,
    `SUMMARY:${text(e.title)}`,
    `DESCRIPTION:${text(e.url)}`,
    ...alarm("P1D"),
    ...alarm("PT1H"),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(fold)
    .join("\r\n");
}

export function saveCalendar(e: { id: string; title: string; at: bigint; url: string; now: bigint }): void {
  const url = URL.createObjectURL(new Blob([calendarFile(e)], { type: "text/calendar" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "bounty-deadline.ics";
  a.click();
  URL.revokeObjectURL(url);
}
