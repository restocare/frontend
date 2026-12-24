"use client";

import { useQuery } from "@tanstack/react-query";
import { publicBookingRulesApi, queryKeys, type PublicBookingRules } from "@/src/api/api";
import {
  MAX_MINUTES,
  MIN_MINUTES,
  SERVER_NOTICE_MINUTES,
  STEP_MINUTES,
} from "@/src/lib/booking-v2/schedule";

/** The booking rules (CRM → Booking Rules) a category is judged by, in minutes. */
export interface HourlyRules {
  minMinutes: number;
  maxMinutes: number;
  noticeMinutes: number;
  stepMinutes: number;
  /** Whether the server has answered; false means these are the built-in fallback. */
  live: boolean;
}

/** What the storefront offered before the rules were editable: used until the server answers once. */
export const FALLBACK_RULES: HourlyRules = {
  minMinutes: MIN_MINUTES,
  maxMinutes: MAX_MINUTES,
  noticeMinutes: SERVER_NOTICE_MINUTES,
  stepMinutes: STEP_MINUTES,
  live: false,
};

/** The rules for one category (its effective values), else the defaults. */
export function rulesFor(snapshot: PublicBookingRules | undefined, categoryId?: number | null): HourlyRules {
  if (!snapshot) return FALLBACK_RULES;
  const own = categoryId != null ? snapshot.categories.find((c) => c.categoryId === categoryId) : undefined;
  const src = own ?? snapshot.defaults;
  return {
    minMinutes: src.minMinutes,
    maxMinutes: src.maxMinutes,
    noticeMinutes: src.noticeMinutes,
    stepMinutes: src.stepMinutes || snapshot.defaults.stepMinutes || STEP_MINUTES,
    live: true,
  };
}

/**
 * The live booking rules for a category, from GET /v1/booking-rules. Until
 * they arrive the storefront uses the figures it always had (7 to 12 hours,
 * 90 minutes' notice). A stale copy can only make the server refuse a booking,
 * never let a bad one through — but with pay-first checkout a refusal comes
 * after the payment, so the live rules are read on every booking page.
 */
export function useBookingRules(categoryId?: number | null): HourlyRules {
  const { data } = useQuery({
    queryKey: queryKeys.bookingRules,
    queryFn: () => publicBookingRulesApi.get(),
    staleTime: 60_000,
    retry: 1,
  });
  return rulesFor(data, categoryId);
}
