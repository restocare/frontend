"use client";

/**
 * Live staff availability for the storefront: one public request per
 * location, shared by every tile and banner on the page through React
 * Query, refreshed every 30 s (the backend caches for the same 30 s).
 *
 * With the admin's Inventory switch OFF the answer has no categories, so
 * `rowFor` returns null everywhere and the pages look exactly as before.
 */

import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { availabilityApi, type PublicCategoryAvailability } from "@/src/api/availability";
import { queryKeys } from "@/src/api/query-keys";

export const AVAILABILITY_REFRESH_MS = 30_000;

export interface LiveAvailability {
  /** True once a snapshot arrived with the switch ON. */
  enabled: boolean;
  /**
   * The switch is ON but we have no coordinates: figures would be for all of
   * NCR, so the pages show a location warning instead of a badge.
   */
  needsLocation: boolean;
  rowFor: (categoryId: number) => PublicCategoryAvailability | null;
}

export function useLiveAvailability(
  coords: { lat: number; lng: number } | null | undefined,
): LiveAvailability {
  const { data } = useQuery({
    queryKey: queryKeys.availabilityAt(coords ?? null),
    queryFn: () => availabilityApi.public(coords ? { lat: coords.lat, lng: coords.lng } : {}),
    staleTime: AVAILABILITY_REFRESH_MS,
    refetchInterval: AVAILABILITY_REFRESH_MS,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
    // A failure must never break the page: we simply show no badge.
    retry: 1,
  });

  const located = Boolean(coords);
  return useMemo(() => {
    const byId = new Map<number, PublicCategoryAvailability>();
    if (located) for (const row of data?.categories ?? []) byId.set(row.categoryId, row);
    const enabled = data?.enabled === true;
    return {
      enabled,
      needsLocation: enabled && !located,
      rowFor: (categoryId: number) => byId.get(categoryId) ?? null,
    };
  }, [data, located]);
}
