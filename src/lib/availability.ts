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

  return useMemo(() => {
    const byId = new Map<number, PublicCategoryAvailability>();
    for (const row of data?.categories ?? []) byId.set(row.categoryId, row);
    return {
      enabled: data?.enabled === true,
      rowFor: (categoryId: number) => byId.get(categoryId) ?? null,
    };
  }, [data]);
}
