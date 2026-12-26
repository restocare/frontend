import { apiClient } from "./apiClient";
import { toQueryString } from "./_shared";

/**
 * CRM → Live Availability (the "Inventory" feature): how many partners of each
 * trade are free right now and for a scheduled day, with the manual overrides.
 * The customer app and the website read the public form of the same figures.
 */
export type AvailabilityBandKey = "none" | "few" | "some" | "many";

export interface AvailabilityBand {
  key: AvailabilityBandKey;
  label: string;
}

export interface CategoryAvailability {
  categoryId: number;
  name: string;
  hourly: boolean;
  instant: { slot: { date: string; time: string } | null; band: AvailabilityBand };
  schedule: { date: string; start: string; end: string; band: AvailabilityBand };
  nextFreeSlot: { date: string; time: string } | null;
  source: "AUTO" | "MANUAL";
  hidden: boolean;
  counts: {
    pool: number;
    onDuty: number;
    live: number;
    instantFree: number;
    instantPending: number;
    scheduleSupply: number;
    scheduleFree: number;
    schedulePending: number;
  };
}

export interface AvailabilitySnapshot {
  generatedAt: string;
  point: { lat: number; lng: number } | null;
  zoneIds: number[];
  zoneRestricted: boolean;
  presenceStaleMinutes: number;
  enabled: boolean;
  categories: CategoryAvailability[];
}

export interface AvailabilityQuery {
  lat?: number;
  lng?: number;
  /** Day for the schedule count (IST), default tomorrow. */
  date?: string;
  start?: string;
  end?: string;
}

export type AvailabilityOverrideMode = "AUTO" | "MANUAL" | "HIDDEN";

export interface AvailabilityOverride {
  overrideId: number;
  categoryId: number;
  geofenceId: number | null;
  mode: AvailabilityOverrideMode;
  instantCount: number;
  scheduleCount: number;
  nextFreeTime: string | null;
  note: string | null;
  validUntil: string | null;
  updatedBy: number | null;
  updatedAt: string;
  category: { name: string };
  geofence: { name: string; color: string } | null;
}

export interface UpsertAvailabilityOverride {
  categoryId: number;
  geofenceId?: number | null;
  mode: AvailabilityOverrideMode;
  instantCount?: number;
  scheduleCount?: number;
  nextFreeTime?: string | null;
  note?: string | null;
  validUntil?: string | null;
}

export const availabilityApi = {
  /** GET /v1/admin/availability — the computed figures with exact counts. */
  preview: (q: AvailabilityQuery = {}) =>
    apiClient.get<AvailabilitySnapshot>(`/v1/admin/availability${toQueryString({ ...q })}`),

  /** GET /v1/admin/availability/overrides — every manual override. */
  listOverrides: () =>
    apiClient.get<AvailabilityOverride[]>(`/v1/admin/availability/overrides`),

  /** PUT /v1/admin/availability/overrides — set a trade's figure by hand. */
  upsertOverride: (body: UpsertAvailabilityOverride) =>
    apiClient.put<AvailabilityOverride>(`/v1/admin/availability/overrides`, body),

  /** DELETE /v1/admin/availability/overrides/:id — back to the computed figure. */
  deleteOverride: (overrideId: number) =>
    apiClient.delete<{ ok: boolean }>(`/v1/admin/availability/overrides/${overrideId}`),
};
