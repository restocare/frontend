/**
 * What the storefront says about a trade's live availability (the
 * "Inventory" feature). Pure: the hook in `availability.ts` feeds it the
 * public snapshot row and the components only render what comes out.
 *
 * The owner's rule is a band, never a figure: "5+ available" at most. The
 * backend already applies it; this file only chooses the words and the colour.
 */

import type { PublicCategoryAvailability } from "@/src/api/availability";

export type AvailabilityTone = "good" | "low" | "none";

export interface AvailabilityBadgeState {
  tone: AvailabilityTone;
  /** Short line for a tile, e.g. "5+ available now". */
  text: string;
  /** Second line for the banner, e.g. "Next free slot: today 4:30 pm". */
  detail: string | null;
}

const IST = "Asia/Kolkata";

/** Today's IST calendar day as YYYY-MM-DD, whatever the visitor's clock says. */
export function istDateKey(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: IST,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function addDays(dateKey: string, days: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/** "17:30" → "5:30 pm". Anything unexpected comes back unchanged. */
export function clock12(time: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) return time;
  const h = Number(m[1]);
  const suffix = h >= 12 ? "pm" : "am";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${m[2]} ${suffix}`;
}

/** "2027-01-03" → "today" / "tomorrow" / "Sun 3 Jan", relative to IST today. */
export function slotDayLabel(dateKey: string, now: Date = new Date()): string {
  const today = istDateKey(now);
  if (dateKey === today) return "today";
  if (dateKey === addDays(today, 1)) return "tomorrow";
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export function nextSlotText(
  slot: { date: string; time: string } | null,
  now: Date = new Date(),
): string | null {
  if (!slot) return null;
  return `${slotDayLabel(slot.date, now)} ${clock12(slot.time)}`;
}

/**
 * The badge for one trade. "Now" (the instant band) leads; when nobody is free
 * right now the next free slot takes over, so the customer still sees a way
 * to book rather than a dead end.
 */
export function availabilityBadge(
  row: PublicCategoryAvailability,
  now: Date = new Date(),
): AvailabilityBadgeState {
  const instant = row.instant.band.key;
  // Someone is free now: the earliest start is the instant slot (notice rule applied).
  const earliest = nextSlotText(row.instant.slot ?? row.nextFreeSlot, now);
  const detail = earliest ? `Earliest start ${earliest}` : null;

  if (instant === "many") return { tone: "good", text: "5+ available now", detail };
  if (instant === "some") return { tone: "good", text: "Available now", detail };
  if (instant === "few") return { tone: "low", text: "Only a few left", detail };

  // Nobody free right now: only a real free slot (never the instant slot,
  // which is merely the earliest time a booking could start) is worth showing.
  const next = nextSlotText(row.nextFreeSlot, now);
  if (next) {
    return { tone: "none", text: `Next free ${next}`, detail: "Fully booked right now" };
  }
  if (row.schedule.band.key !== "none") {
    return {
      tone: "none",
      text: "Book for a later date",
      detail: "Fully booked right now",
    };
  }
  return { tone: "none", text: "Fully booked right now", detail: null };
}
