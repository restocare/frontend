"use client";

/**
 * The live availability pill ("5+ available now") shown beside a trade on the
 * home tiles and the category banner. Renders nothing without a state, which
 * is what every page gets while the admin's Inventory switch is OFF.
 */

import type { AvailabilityBadgeState, AvailabilityTone } from "@/src/lib/availability-badge";

const TONE: Record<AvailabilityTone, { pill: string; dot: string }> = {
  good: { pill: "bg-emerald-50 text-emerald-700 ring-emerald-200", dot: "bg-emerald-500" },
  low: { pill: "bg-amber-50 text-amber-700 ring-amber-200", dot: "bg-amber-500" },
  none: { pill: "bg-gray-100 text-gray-600 ring-gray-200", dot: "bg-gray-400" },
};

export function AvailabilityBadge({
  state,
  size = "md",
  showDetail = false,
  className = "",
}: {
  state: AvailabilityBadgeState | null;
  /** `sm` for the home tiles, `md` for the category banner. */
  size?: "sm" | "md";
  /** Add the second line (next free slot) after the pill. */
  showDetail?: boolean;
  className?: string;
}) {
  if (!state) return null;
  const tone = TONE[state.tone];
  const live = state.tone !== "none";
  const sizing =
    size === "sm"
      ? "gap-1 px-1.5 py-0.5 text-[10px] font-semibold"
      : "gap-1.5 px-2.5 py-1 text-xs font-semibold sm:text-sm";

  return (
    <span className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 ${className}`}>
      <span
        className={`inline-flex items-center rounded-full ring-1 ${tone.pill} ${sizing}`}
        title="Live staff availability near you"
        data-testid="availability-badge"
        data-tone={state.tone}
      >
        <span className="relative flex h-1.5 w-1.5 shrink-0">
          {live ? (
            <span
              className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${tone.dot}`}
              aria-hidden
            />
          ) : null}
          <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${tone.dot}`} />
        </span>
        {state.text}
      </span>
      {showDetail && state.detail ? (
        <span className="text-xs text-rc-muted sm:text-sm">{state.detail}</span>
      ) : null}
    </span>
  );
}
