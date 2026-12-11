import { apiClient } from "./apiClient";

/**
 * CRM → Booking Rules: how short, how long and how soon a customer booking may
 * be, by category. GET/PUT /v1/admin/booking-rules. Figures are minutes on the
 * wire; the page shows hours.
 */
export interface BookingRuleDefaults {
  minMinutes: number;
  maxMinutes: number;
  noticeMinutes: number;
  stepMinutes: number;
  /** Start-only request → end = start + the category's default length. */
  autoEndTime: boolean;
}

export interface BookingRuleOverrides {
  /** Booked by the hour (start + end chosen by the customer). Sub-categories inherit it. */
  hourly: boolean;
  minMinutes: number | null;
  maxMinutes: number | null;
  defaultMinutes: number | null;
  noticeMinutes: number | null;
}

export interface BookingCategoryRule {
  categoryId: number;
  name: string;
  parentId: number | null;
  /** The category's own values (null = inherits from its parent / the defaults). */
  own: BookingRuleOverrides;
  /** What a booking in this category is actually judged by. */
  effective: BookingRuleDefaults & { hourly: boolean; defaultMinutes: number };
}

export interface BookingRulesSnapshot {
  defaults: BookingRuleDefaults;
  categories: BookingCategoryRule[];
}

export const bookingRulesApi = {
  /** GET /v1/admin/booking-rules — defaults plus every category. */
  getAll: () => apiClient.get<BookingRulesSnapshot>(`/v1/admin/booking-rules`),

  /** PUT /v1/admin/booking-rules/defaults */
  updateDefaults: (body: Partial<BookingRuleDefaults>) =>
    apiClient.put<BookingRulesSnapshot>(
      `/v1/admin/booking-rules/defaults`,
      body,
    ),

  /** PUT /v1/admin/booking-rules/categories/:id — null clears a field so it inherits. */
  updateCategory: (categoryId: number, body: Partial<BookingRuleOverrides>) =>
    apiClient.put<BookingRulesSnapshot>(
      `/v1/admin/booking-rules/categories/${categoryId}`,
      body,
    ),

  /** DELETE /v1/admin/booking-rules/categories/:id — back to inheriting the length rules (hourly is kept). */
  resetCategory: (categoryId: number) =>
    apiClient.delete<BookingRulesSnapshot>(
      `/v1/admin/booking-rules/categories/${categoryId}`,
    ),
};
