"use client";

/**
 * Shown in place of a live-availability badge when the visitor's location is
 * unknown: without it the figures would be for all of NCR, which is not what
 * "near you" promises. One tap re-asks the browser; when the browser has
 * already refused, the line says where to switch it back on.
 */

import { useCurrentLocation } from "@/src/lib/location";

export function LocationWarning({
  what = "live availability near you",
  size = "md",
  className = "",
}: {
  /** What the location unlocks, e.g. "how many chefs are free for this slot". */
  what?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const { loading, error, detect } = useCurrentLocation();
  const denied = /denied|permission/i.test(error ?? "");
  const sizing =
    size === "sm" ? "px-2 py-1 text-[11px]" : "px-3 py-2 text-xs sm:text-sm";

  return (
    <span
      className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-amber-50 font-medium text-amber-800 ring-1 ring-amber-200 ${sizing} ${className}`}
      role="status"
      data-testid="location-warning"
    >
      <span aria-hidden>⚠</span>
      {loading ? (
        <span>Detecting your location…</span>
      ) : (
        <>
          <span>
            {denied
              ? `Location is blocked, so we can’t show ${what}. Allow it from the icon in your browser’s address bar, then tap retry.`
              : `Turn on location to see ${what}.`}
          </span>
          <button
            type="button"
            onClick={detect}
            className="rounded-full bg-amber-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-700 sm:text-xs"
          >
            {denied ? "Retry" : "Use my location"}
          </button>
        </>
      )}
    </span>
  );
}
