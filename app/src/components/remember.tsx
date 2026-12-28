/**
 * Runs `note` when it's drawn, and again on every redraw: for writing down
 * something the page has just shown (the app uses no effects). `note` must be
 * safe to repeat, and write only when something changed.
 */
export function Remember({ note }: { note: () => void }) {
  return <span hidden ref={(el) => void (el && note())} />;
}
