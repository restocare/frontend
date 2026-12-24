"use client";

/**
 * Step 3 of the hourly wizard: review, how many people, coupon, payment,
 * confirm. Online payment runs Razorpay first and creates the bookings once
 * the signature verifies, the same order of events as the flow-1 checkout.
 * One booking is created per person per day.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  bookingApi,
  couponsApi,
  newCheckoutKey,
  paidButNotBooked,
  paidWith,
  paymentsApi,
  type CustomerCoupon,
  type PaidWith,
} from "@/src/api/api";
import { useCustomerAuth } from "@/src/lib/customer-auth";
import { formatInr, gstLabel, nightChargeLabel } from "@/src/lib/booking-v2/pricing";
import { usePricingRates } from "@/src/lib/booking-v2/use-pricing-rates";
import { trackPurchaseOnce } from "@/lib/meta";
import {
  clockNow,
  fmtDateLong,
  fmtDateShort,
  fmtDuration,
  fmtEndTime,
  fmtTime,
  startStillAccepted,
} from "@/src/lib/booking-v2/schedule";
import {
  addDaysISO,
  buildPayloads,
  clearDraft,
  draftCopy,
  draftDays,
  fullBill,
  isFixedDraft,
  isWeekDraft,
} from "@/src/lib/booking-v2/draft";
import { loadRazorpayScript, openRazorpay } from "@/src/lib/razorpay";
import { SpinnerIcon } from "@/src/components/icons";
import type { StepProps } from "./wizard";
import { emojiForCategory } from "./category-page-v2";
import { categoryHref } from "@/lib/category-slugs";
import { ExtraServices } from "./extra-services";
import {
  BillRow,
  Card,
  CheckGlyph,
  ChoiceCard,
  Hint,
  LinkButton,
  PinGlyph,
  PrimaryButton,
  SecondaryButton,
  SectionTitle,
  SummaryCard,
  Thumb,
  WizardLayout,
  inputClass,
} from "./shell";

const MAX_PEOPLE = 5;

type PaymentMode = "RAZORPAY" | "COD";

export function StepReview({ draft, update, goTo, leave }: StepProps) {
  const router = useRouter();
  const { user, isLoggedIn, isHydrating } = useCustomerAuth();

  const loginUrl = `/account/login?redirect=${encodeURIComponent(
    `/booking/${draft.serviceId}?step=review`,
  )}`;
  useEffect(() => {
    if (!isHydrating && !isLoggedIn) router.replace(loginUrl);
  }, [isHydrating, isLoggedIn, router, loginUrl]);

  const isChef = draft.categoryName.toLowerCase().includes("chef");
  // A fixed package (Deep Cleaning) is one job by one crew: no headcount.
  const fixed = isFixedDraft(draft);
  const copy = draftCopy(draft);
  const week = isWeekDraft(draft);
  const dayCount = draftDays(draft);
  const range = `${fmtDateShort(draft.date)} - ${fmtDateShort(addDaysISO(draft.date, dayCount - 1))}`;
  const nounOne = isChef ? "chef" : fixed ? "crew" : "person";
  const nounMany = isChef ? "chefs" : "people";
  const qtyLabel = isChef ? "Chefs" : "People";

  /* ------------------------------- coupons -------------------------------- */

  const [coupons, setCoupons] = useState<CustomerCoupon[]>([]);
  // The coupon in use is read from the list, which is priced for THESE hours
  // and this category; the apply call answers at the lowest tier, so its reply
  // is never kept.
  const applied = coupons.find((c) => c.isApplied && !c.isUsed) ?? null;
  const [couponInput, setCouponInput] = useState("");
  const [couponBusy, setCouponBusy] = useState(false);
  const [couponError, setCouponError] = useState<string | null>(null);

  // The hours and category being booked, so a tiered coupon is listed at the
  // rate they earn (and one they do not reach says how many hours it needs).
  const couponMinutes = draft.end - draft.start;
  const couponContext = { minutes: couponMinutes, categoryIds: [draft.categoryId] };
  // The hours the list was loaded for: while they differ the list is stale.
  const [couponsFor, setCouponsFor] = useState<number | null>(null);
  const couponsStale = couponsFor !== couponMinutes;

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    couponsApi
      .list({ minutes: couponMinutes, categoryIds: [draft.categoryId] })
      .then((list) => {
        if (cancelled) return;
        setCoupons(list);
        setCouponsFor(couponMinutes);
      })
      .catch(() => {
        if (cancelled) return;
        setCoupons([]);
        setCouponsFor(couponMinutes);
      });
    return () => {
      cancelled = true;
    };
  }, [user, couponMinutes, draft.categoryId]);

  const applyCoupon = async (code: string) => {
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) return;
    setCouponBusy(true);
    setCouponError(null);
    try {
      const result = await couponsApi.apply(trimmed);
      const list = await couponsApi.list(couponContext);
      if (!list.some((c) => c.couponId === result.couponId)) {
        // Applied on the server but not offered for this booking (another
        // category): take it back rather than show a discount that will not hold.
        await couponsApi.remove(result.couponId).catch(() => undefined);
        setCoupons(await couponsApi.list(couponContext));
        setCouponError(`${result.code} does not apply to this booking.`);
        return;
      }
      setCoupons(list);
      setCouponInput("");
    } catch (e) {
      setCouponError(e instanceof Error ? e.message : `${trimmed} is not a valid code.`);
    } finally {
      setCouponBusy(false);
    }
  };

  const removeCoupon = async () => {
    if (!applied) return;
    setCouponBusy(true);
    try {
      await couponsApi.remove(applied.couponId);
    } catch {
      // Best effort: the booking simply will not carry the code.
    } finally {
      // Best effort, as before: the booking simply will not carry the code.
      setCoupons((current) => current.map((c) => ({ ...c, isApplied: false })));
      setCouponBusy(false);
    }
  };

  /* ---------------------------- amounts and pay --------------------------- */

  const minutes = draft.end - draft.start;
  const quantity = draft.quantity;
  // Main service (coupon on it) plus any services added for the same time.
  const rates = usePricingRates();
  const full = fullBill(draft, applied, rates);
  const bill = { ...full.main, total: full.total };
  const extras = draft.extras ?? [];
  const payment = draft.paymentMode;
  const couponNeedsPrepay = !!applied?.prepaidOnly && payment === "COD";

  const [placing, setPlacing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{
    ids: number[];
    mode: PaymentMode;
    total: number;
    /** Paid online, but some or all bookings could not be made. */
    problem?: string | null;
  } | null>(null);

  const confirm = async () => {
    setError(null);
    if (!user?.id) {
      router.replace(loginUrl);
      return;
    }
    if (!draft.address) {
      goTo("address");
      return;
    }
    if (!payment) {
      setError("Choose a payment method.");
      return;
    }
    if (couponNeedsPrepay) {
      setError(`Coupon ${applied?.code} only works with online payment. Pay online, or remove the coupon.`);
      return;
    }
    if (couponsStale) {
      setError("Updating your offers. Please try again in a moment.");
      return;
    }
    // A tiered coupon the booked hours do not reach is refused by the server, after payment.
    if (applied?.needsMinHours != null) {
      setError(
        `Coupon ${applied.code} needs a booking of ${applied.needsMinHours} hours or more. Add hours, or remove the coupon.`,
      );
      return;
    }
    // The start offered can sit just over the server's notice and the page may
    // have been open a while: re-check before any money moves.
    if (!startStillAccepted(draft.date, draft.start, clockNow())) {
      goTo("time");
      return;
    }

    setPlacing(true);
    try {
      const payloads = buildPayloads(
        { ...draft, paymentMode: payment },
        Number(user.id),
        applied,
        newCheckoutKey(),
        rates,
      );

      // Pay online: take and verify the payment first. Nothing is booked yet,
      // so a cancelled or failed payment leaves no booking behind. The signed
      // ids then ride on every booking, which the server creates already paid.
      let paid: PaidWith | null = null;
      if (payment === "RAZORPAY") {
        // First ask the server whether it would accept every booking as it
        // will be sent, so a rule this page did not know refuses it with
        // nothing paid, not after the payment.
        for (const payload of payloads) await bookingApi.validate(payload);
        const ok = await loadRazorpayScript();
        if (!ok) throw new Error("Could not load the payment gateway. Please try again.");
        const order = await paymentsApi.createOrder(bill.total, "INR");
        if (!order?.id || !order?.keyId) {
          throw new Error("Could not start the payment. Please try again.");
        }
        const signature = await openRazorpay(
          order,
          {
            name: user.name ?? undefined,
            email: user.email ?? undefined,
            contact: user.mobile ?? user.phone ?? undefined,
          },
          `${draft.serviceName}, ${fmtDateLong(draft.date)}`,
        );
        const verification = await paymentsApi.verify(signature);
        if (!verification?.success) {
          throw new Error(verification?.message ?? "Payment could not be verified.");
        }
        paid = paidWith(signature);
      }

      const ids: number[] = [];
      try {
        for (const payload of payloads) {
          const result = await bookingApi.create(paid ? { ...payload, ...paid } : payload);
          ids.push(result.bookingId);
        }
      } catch (e) {
        if (!paid) throw e;
        // Paid: leave the review step for the done screen, which has no
        // Confirm, so a retry cannot take a second payment; support books or
        // refunds from the payment ID shown.
        clearDraft();
        setDone({
          ids,
          mode: payment,
          total: bill.total,
          problem: paidButNotBooked(paid.razorpayPaymentId, ids.length ? "some of the bookings" : "the booking"),
        });
        window.scrollTo(0, 0);
        return;
      }
      clearDraft();
      // Meta Purchase, once per order (the booking ids identify the order).
      trackPurchaseOnce(
        ids.join("-"),
        {
          value: bill.total,
          currency: "INR",
          content_ids: [String(draft.serviceId)],
          content_type: "product",
          num_items: ids.length,
        },
        { email: user?.email ?? undefined, phone: user?.mobile ?? user?.phone ?? undefined },
      );
      setDone({ ids, mode: payment, total: bill.total });
      window.scrollTo(0, 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Booking failed. Please try again.");
    } finally {
      setPlacing(false);
    }
  };

  /* -------------------------------- render -------------------------------- */

  const address = draft.address;
  const addressLine = address
    ? [address.address, `${address.city}${address.zipCode ? ` ${address.zipCode}` : ""}`]
        .filter(Boolean)
        .join(", ")
    : "";

  const crumbs = [
    { label: "Home", href: "/" },
    { label: draft.categoryName, href: categoryHref(draft.categoryId) },
    { label: "Date & time", onClick: () => goTo("time") },
    { label: "Address", onClick: () => goTo("address") },
    { label: "Review" },
  ];

  if (done) {
    const idText = done.ids.filter(Boolean).map((id) => `#${id}`).join(", ");
    return (
      <main className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <Card className="mx-auto max-w-xl p-8 text-center sm:p-10">
          <div className="mx-auto mb-5 grid h-20 w-20 place-items-center rounded-full bg-rc-green text-white">
            <CheckGlyph className="h-10 w-10" />
          </div>
          <h1 className="m-0 text-2xl font-bold tracking-tight sm:text-3xl">
            {done.ids.length ? "Booking confirmed" : "Payment received"}
          </h1>
          {done.problem ? (
            <p className="m-0 mt-5 rounded-xl bg-rc-yellow-tint/60 px-4 py-3 text-left text-sm text-gray-800" role="alert">
              {done.problem}
            </p>
          ) : null}
          {idText ? (
            <p className="m-0 mt-2 text-sm text-gray-500">
              Booking {done.ids.length > 1 ? "IDs" : "ID"}{" "}
              <strong className="text-gray-900">{idText}</strong>
            </p>
          ) : null}
          <p className="m-0 mt-5 text-[15px] leading-relaxed text-gray-600">
            {quantity} {quantity === 1 ? draft.serviceName : `× ${draft.serviceName}`}{" "}
            {week ? `for ${dayCount} days, ${range}, every day` : `on ${fmtDateLong(draft.date)},`}{" "}
            {fixed ? `starting ${fmtTime(draft.start)}` : `${fmtTime(draft.start)} to ${fmtEndTime(draft.end)}`}, at{" "}
            {addressLine || "your address"}
            {extras.length ? `, plus ${extras.map((x) => x.serviceName).join(", ")}` : ""}. {formatInr(done.total)}{" "}
            {done.mode === "COD" ? "to pay after the service." : "paid online."}
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link
              href="/account/orders"
              className="inline-flex h-12 items-center justify-center rounded-xl bg-rc-yellow px-7 text-sm font-bold text-gray-900 transition hover:brightness-95"
            >
              View my bookings
            </Link>
            <button
              type="button"
              onClick={leave}
              className="inline-flex h-12 items-center justify-center rounded-xl border border-gray-200 bg-white px-7 text-sm font-semibold text-gray-900 transition hover:bg-gray-50"
            >
              {fixed ? "Book another service" : `Book another ${nounOne}`}
            </button>
          </div>
        </Card>
      </main>
    );
  }

  const payments: { id: PaymentMode; name: string; note: string }[] = [
    { id: "RAZORPAY", name: "Pay online", note: "UPI, cards and netbanking" },
    { id: "COD", name: "Pay on Arrival", note: `Cash or UPI to the ${nounOne} after the service` },
  ];

  const unusedCoupons = coupons.filter((c) => !c.isUsed && c.couponId !== applied?.couponId);

  const action = (
    <div className="space-y-2">
      <p className="text-center text-xs text-gray-400">
        By confirming, you agree to our{" "}
        <a
          href="/terms-and-conditions"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-gray-600"
        >
          Terms &amp; Conditions
        </a>{" "}
        and{" "}
        <a
          href="/refund-cancellation-policy"
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2 hover:text-gray-600"
        >
          Refund &amp; Cancellation Policy
        </a>
        .
      </p>
      <PrimaryButton onClick={confirm} disabled={!payment || !address || placing} wide>
        {placing ? <SpinnerIcon className="h-5 w-5" /> : "Confirm booking"}
      </PrimaryButton>
    </div>
  );

  const sidebar = (
    <SummaryCard
      image={draft.serviceImage}
      fallback={emojiForCategory(draft.categoryName)}
      name={draft.serviceName}
      sub={copy.sub}
      onChange={leave}
      details={[
        week ? { label: "Dates", value: range } : { label: "Date", value: fmtDateLong(draft.date) },
        { label: "Time", value: copy.time },
        ...(fixed ? [] : [{ label: qtyLabel, value: String(quantity) }]),
        ...(extras.length ? [{ label: "Added", value: `${extras.length} more` }] : []),
        { label: "Payment", value: payments.find((p) => p.id === payment)?.name ?? "Not chosen" },
      ]}
      rows={
        <>
          <BillRow
            label={copy.billLabel(quantity > 1 ? ` × ${quantity} ${nounMany}` : "")}
            value={formatInr(bill.subtotal)}
          />
          {extras.length ? (
            <BillRow
              label={`${extras.length} more service${extras.length === 1 ? "" : "s"}`}
              value={formatInr(full.extrasBase)}
            />
          ) : null}
          {full.platformFee > 0 ? (
            <BillRow label="Platform fee" value={formatInr(full.platformFee)} />
          ) : null}
          {full.nightCharge > 0 ? (
            <BillRow label={nightChargeLabel(full.nightCharge, rates)} value={formatInr(full.nightCharge)} />
          ) : null}
          {applied && bill.couponSaving > 0 ? (
            <BillRow label={`Coupon ${applied.code}`} value={`−${formatInr(bill.couponSaving)}`} tone="discount" />
          ) : null}
          <BillRow label={gstLabel(rates)} value={formatInr(full.tax)} />
        </>
      }
      total={formatInr(bill.total)}
      totalLabel="Amount payable"
      action={action}
      note={
        error ? (
          <span className="font-medium text-rc-red">{error}</span>
        ) : payment ? (
          "Taxes included."
        ) : (
          "Choose a payment method to confirm."
        )
      }
    />
  );

  return (
    <WizardLayout
      current={2}
      title={copy.title}
      crumbs={crumbs}
      sidebar={sidebar}
      bar={{
        total: formatInr(bill.total),
        note: payment ? "amount payable, taxes included" : "choose a payment method",
        action,
      }}
    >
      {isHydrating || !isLoggedIn ? (
        <div className="flex justify-center py-16 text-gray-400">
          <SpinnerIcon className="h-7 w-7" />
        </div>
      ) : (
        <>
          <Card className="p-5 sm:p-6">
            <div className="flex items-start gap-4">
              <Thumb src={draft.serviceImage}>{emojiForCategory(draft.categoryName)}</Thumb>
              <div className="min-w-0 flex-1">
                <h2 className="m-0 text-lg font-bold">{draft.serviceName}</h2>
                <p className="m-0 mt-1 text-sm text-gray-600">
                  {fixed
                    ? `${fmtDateLong(draft.date)}, starting ${fmtTime(draft.start)}`
                    : week
                      ? `${dayCount} days, ${range}, every day ${fmtTime(draft.start)} to ${fmtTime(draft.end)} (${fmtDuration(minutes)})`
                      : `${fmtDateLong(draft.date)}, ${fmtTime(draft.start)} to ${fmtTime(draft.end)} (${fmtDuration(minutes)})`}
                </p>
              </div>
              <LinkButton onClick={() => goTo("time")}>Edit</LinkButton>
            </div>
            {fixed ? null : (
            <div className="mt-4 flex items-center justify-between gap-4 border-t border-gray-100 pt-4">
              <div>
                <p className="m-0 text-sm font-semibold">{qtyLabel}</p>
                <p className="m-0 text-xs text-gray-500">Same hours for each {nounOne}. Each one is a separate booking.</p>
              </div>
              <div
                className="inline-flex items-center rounded-full border border-gray-200 bg-white"
                aria-label={`Number of ${nounMany}`}
              >
                <button
                  type="button"
                  aria-label={`One ${nounOne} fewer`}
                  disabled={quantity <= 1}
                  onClick={() => update({ quantity: Math.max(1, quantity - 1) })}
                  className="h-10 w-10 rounded-full text-xl leading-none text-gray-900 transition hover:bg-gray-50 disabled:text-gray-300 disabled:hover:bg-transparent"
                >
                  −
                </button>
                <output className="min-w-8 text-center font-semibold tabular-nums">{quantity}</output>
                <button
                  type="button"
                  aria-label={`One ${nounOne} more`}
                  disabled={quantity >= MAX_PEOPLE}
                  onClick={() => update({ quantity: Math.min(MAX_PEOPLE, quantity + 1) })}
                  className="h-10 w-10 rounded-full text-xl leading-none text-gray-900 transition hover:bg-gray-50 disabled:text-gray-300 disabled:hover:bg-transparent"
                >
                  +
                </button>
              </div>
            </div>
            )}
          </Card>

          {week ? null : <ExtraServices draft={draft} update={update} />}

          <Card className="p-5 sm:p-6">
            <div className="flex items-start gap-4">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-gray-50 text-rc-yellow-deep" aria-hidden>
                <PinGlyph className="h-6 w-6" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="m-0 text-base font-bold">
                  {address
                    ? `${address.label}${address.restaurantName ? `, ${address.restaurantName}` : ""}`
                    : "No address yet"}
                </h2>
                <p className="m-0 mt-1 text-sm text-gray-600">
                  {address ? addressLine : "Add one on the previous step."}
                </p>
                {address ? (
                  <p className="m-0 mt-1 text-xs text-gray-500">
                    {[address.contactName, address.phone].filter(Boolean).join(", ")}
                  </p>
                ) : null}
              </div>
              <LinkButton onClick={() => goTo("address")}>Change</LinkButton>
            </div>
          </Card>

          <Card className="p-5 sm:p-6">
            <SectionTitle>Coupon</SectionTitle>
            {applied ? (
              <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-[#E6F4EA] px-4 py-3 text-sm font-semibold text-rc-green">
                <span>
                  {applied.code} applied
                  {applied.discountType === "FLAT_TOTAL" && applied.flatTotal != null
                    ? `, ${formatInr(applied.flatTotal)} + GST for one booking`
                    : applied.discountPercent
                      ? `, ${applied.discountPercent}% off`
                      : ""}
                </span>
                <button
                  type="button"
                  onClick={removeCoupon}
                  disabled={couponBusy}
                  className="text-sm font-semibold text-rc-yellow-deep hover:underline disabled:opacity-50"
                >
                  Remove
                </button>
              </div>
            ) : (
              <form
                className="mt-4 flex max-w-md gap-2"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  void applyCoupon(couponInput);
                }}
              >
                <label htmlFor="coupon-code" className="sr-only">
                  Coupon code
                </label>
                <input
                  id="coupon-code"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="Coupon code"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className={`${inputClass} min-w-0 flex-1 uppercase placeholder:normal-case`}
                />
                <SecondaryButton type="submit" disabled={couponBusy || !couponInput.trim()}>
                  {couponBusy ? "Applying…" : "Apply"}
                </SecondaryButton>
              </form>
            )}
            {couponError ? <Hint error>{couponError}</Hint> : null}
            {!applied && unusedCoupons.length > 0 ? (
              <div className="mt-4">
                <p className="m-0 mb-2 text-xs font-semibold text-gray-500">Your coupons</p>
                <div className="grid gap-2 md:grid-cols-2">
                  {unusedCoupons.map((c) => (
                    <button
                      key={c.couponId}
                      type="button"
                      disabled={couponBusy}
                      onClick={() => applyCoupon(c.code)}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-dashed border-rc-yellow-deep bg-rc-yellow-tint/30 px-3.5 py-2.5 text-left transition hover:bg-rc-yellow-tint/60 disabled:opacity-50"
                    >
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold">{c.code}</span>
                        <span className="block text-xs text-gray-500">
                          {c.discountType === "FLAT_TOTAL" && c.flatTotal != null
                            ? `${formatInr(c.flatTotal)} + GST for this booking`
                            : c.description || `${c.discountPercent}% off your booking`}
                          {c.prepaidOnly ? " (online payment only)" : ""}
                        </span>
                      </span>
                      <span className="text-sm font-semibold text-rc-yellow-deep">Apply</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </Card>

          <Card className="p-5 sm:p-6">
            <SectionTitle>Payment method</SectionTitle>
            <div className="mt-4 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Payment method">
              {payments.map((m) => (
                <ChoiceCard
                  key={m.id}
                  selected={payment === m.id}
                  onSelect={() => update({ paymentMode: m.id })}
                  title={m.name}
                  meta={m.note}
                />
              ))}
            </div>
            {couponNeedsPrepay ? (
              <Hint error>Coupon {applied?.code} only works with online payment.</Hint>
            ) : null}
            {error ? <Hint error>{error}</Hint> : null}
          </Card>
        </>
      )}
    </WizardLayout>
  );
}
