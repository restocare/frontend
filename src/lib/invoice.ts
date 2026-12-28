/**
 * Open a booking's invoice: the backend renders it (GET /v1/booking/:id/invoice),
 * the same page the customer app and the admin panel open, so the GST invoice
 * number, the CGST/SGST split and the letterhead are printed from one place.
 *
 * The invoice route is a plain link that cannot carry our Bearer header, so we
 * first ask the authenticated invoice-link route for a 15-minute token; an
 * older backend without that route falls back to the bare URL.
 */
import type { BookingRecord } from "@/src/api/api";
import { API_BASE_URL, getToken } from "@/src/api/apiClient";

export function invoiceUrl(bookingId: number, path?: string | null): string {
  if (typeof path === "string" && path.startsWith("/booking/")) return `${API_BASE_URL}/v1${path}`;
  return `${API_BASE_URL}/v1/booking/${bookingId}/invoice`;
}

export async function openInvoice(booking: BookingRecord): Promise<void> {
  const id = Number(booking.bookingId ?? booking.id) || 0;
  // Open the tab first, inside the click, so popup blockers let it through;
  // the address is filled in once the signed link arrives.
  const win = window.open("about:blank", "_blank", "noopener,noreferrer");
  let url = invoiceUrl(id);
  try {
    const res = await fetch(`${API_BASE_URL}/v1/booking/${id}/invoice-link`, {
      headers: { Authorization: `Bearer ${getToken() ?? ""}` },
    });
    if (res.ok) {
      const body = (await res.json()) as { data?: { path?: string }; path?: string };
      url = invoiceUrl(id, body.data?.path ?? body.path);
    }
  } catch {
    // Network blip: the bare URL still works until INVOICE_LINK_REQUIRED is on.
  }
  if (win) win.location.href = url;
  else window.open(url, "_blank", "noopener,noreferrer");
}
