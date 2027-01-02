/**
 * The line under the hours on the booking screen: how many partners of the
 * trade are free for the slot the customer just picked, at their location.
 *
 * Owner's rule (2027-01-02): under 3 free the number stays private and the
 * line says "few left"; from 3 up the real number is shown ("only 4 left").
 * The backend enforces the threshold (`available` is null below 3), so this
 * file only chooses the words.
 */

import type { AvailabilityBand } from "@/src/api/availability";

export type SlotTone = "good" | "low" | "none";

export interface SlotAvailabilityLine {
  tone: SlotTone;
  text: string;
}

/** Minutes since midnight (may exceed 24 h for a shift past midnight) → "HH:mm". */
export function minutesToClock(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** "chef" → "chefs"; "waiter" → "waiters". Good enough for the trade nouns we use. */
export function plural(noun: string, n: number): string {
  if (n === 1) return noun;
  return /(s|x|ch|sh)$/i.test(noun) ? `${noun}es` : `${noun}s`;
}

export function slotAvailabilityLine(
  window: { band: AvailabilityBand; available: number | null },
  noun: string,
): SlotAvailabilityLine {
  const n = window.available;
  if (n != null && n >= 3) {
    return {
      tone: n <= 4 ? "low" : "good",
      text: `Only ${n} ${plural(noun, n)} left for this slot in your location.`,
    };
  }
  if (window.band.key === "none") {
    return {
      tone: "none",
      text: `No ${noun} is free for this slot in your location. Try another time or date.`,
    };
  }
  // few / some / many without a number: under 3, or an older backend.
  return {
    tone: "low",
    text: `Few ${plural(noun, 2)} left for this slot in your location. Book soon.`,
  };
}
