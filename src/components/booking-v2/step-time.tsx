"use client";

/**
 * Step 1 of the wizard: pick a date, then a start and an end time. A
 * fixed-price package (Deep Cleaning) only asks for the start time; a week
 * keeps its variant's hours and the date is its first day.
 */

import { useEffect, useMemo, useRef } from "react";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { availabilityApi, queryKeys } from "@/src/api/api";
import { useCurrentLocation } from "@/src/lib/location";
import { AVAILABILITY_REFRESH_MS } from "@/src/lib/availability";
import { minutesToClock, slotAvailabilityLine } from "@/src/lib/booking-v2/slot-availability";
import { LocationWarning } from "./location-warning";
import type { BookingDraft } from "@/src/lib/booking-v2/draft";
import { formatInr, gstLabel, nightChargeLabel } from "@/src/lib/booking-v2/pricing";
import { usePricingRates } from "@/src/lib/booking-v2/use-pricing-rates";
import { useBookingRules } from "@/src/lib/booking-v2/use-booking-rules";
import {
  END_LIMIT,
  DAY_START,
  clockNow,
  dayIsBookable,
  earliestStart,
  fmtDateLong,
  fmtDateShort,
  fmtDuration,
  fmtEndTime,
  fmtTime,
  getDays,
  latestStart,
  monthLabel,
  monthShort,
  snapToStep,
  timeOptions,
  validateRange,
} from "@/src/lib/booking-v2/schedule";
import {
  addDaysISO,
  billedNightHours,
  draftCopy,
  draftDays,
  fullBill,
  isFixedDraft,
  isWeekDraft,
} from "@/src/lib/booking-v2/draft";
import { NIGHT_START_MINUTES } from "@/src/lib/booking-v2/hourly-terms";
import type { StepProps } from "./wizard";
import { categoryNoun, emojiForCategory } from "./category-page-v2";
import { categoryHref } from "@/lib/category-slugs";
import {
  BillRow,
  Card,
  ChevronGlyph,
  ClockGlyph,
  Hint,
  PrimaryButton,
  SectionTitle,
  SummaryCard,
  WizardLayout,
} from "./shell";

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(n, lo), hi);
}

/**
 * A time tile: clock badge, caption and the chosen time in large type. The
 * native select sits invisibly over the whole tile, so tapping anywhere
 * opens the picker and the focus ring lands on the tile.
 */
function TimeField({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (v: number) => void;
  options: { value: number; label: string; disabled?: boolean }[];
}) {
  const current = options.find((o) => o.value === value)?.label ?? fmtTime(value);
  return (
    <div className="relative flex min-w-0 items-center gap-3 rounded-2xl border border-gray-200 bg-white px-4 py-3.5 transition hover:border-gray-300 focus-within:border-rc-yellow focus-within:ring-2 focus-within:ring-rc-yellow-tint">
      <span
        className="hidden h-10 w-10 shrink-0 place-items-center rounded-full bg-rc-yellow-tint text-rc-yellow-deep sm:grid"
        aria-hidden
      >
        <ClockGlyph className="h-5 w-5" />
      </span>
      <span className="min-w-0 flex-1" aria-hidden>
        <span className="block text-xs font-medium text-gray-500">{label}</span>
        <span className="block truncate text-base font-bold text-gray-900 sm:text-lg">{current}</span>
      </span>
      <ChevronGlyph className="h-4 w-4 shrink-0 text-gray-400" />
      <select
        id={id}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export function StepTime({ draft, update, goTo, leave }: StepProps) {
  // Snapshot "now" once so the day and slot filtering stays stable.
  const clock = useMemo(() => clockNow(), []);
  const days = useMemo(() => getDays(), []);
  const { rate } = draft;
  const fixed = isFixedDraft(draft);
  const week = isWeekDraft(draft);
  const dayCount = draftDays(draft);
  // The live rules (CRM → Booking Rules): a draft saved under older rules
  // still has to fit the ones the server judges it by now.
  const rules = useBookingRules(draft.categoryId);
  const notice = rules.noticeMinutes;
  const minMinutes = fixed || week ? draft.minMinutes : Math.max(draft.minMinutes, rules.minMinutes);
  const maxMinutes = Math.max(rules.maxMinutes, minMinutes);
  // A week's hours are fixed, so its first day must still have its start ahead.
  const canStart = useMemo(
    () => (iso: string) =>
      week ? earliestStart(iso, clock, notice) <= draft.start : dayIsBookable(iso, minMinutes, clock, notice),
    [week, draft.start, minMinutes, clock, notice],
  );

  // Derived, never stored: the stored pick may have slipped into the past.
  const date = useMemo(() => {
    const ok = days.some((d) => d.value === draft.date) && canStart(draft.date);
    if (ok) return draft.date;
    return days.find((d) => canStart(d.value))?.value ?? draft.date;
  }, [days, draft.date, canStart]);

  const earliest = earliestStart(date, clock, notice);
  const latest = latestStart(minMinutes);
  const start = week ? draft.start : clamp(snapToStep(draft.start), earliest, latest);
  const minEnd = start + minMinutes;
  // An evening shift may run past midnight, up to END_LIMIT (6 AM next day).
  const maxEnd = Math.min(start + maxMinutes, END_LIMIT);
  // A fixed job always blocks the same length of time after its start.
  const end = week
    ? draft.end
    : fixed
      ? start + minMinutes
      : clamp(snapToStep(draft.end), minEnd, maxEnd);

  const startOptions = timeOptions(DAY_START, latest).map((t) => ({
    value: t,
    label: fmtTime(t),
    disabled: t < earliest,
  }));
  const endOptions = timeOptions(minEnd, maxEnd).map((t) => ({ value: t, label: fmtEndTime(t) }));

  const minutes = end - start;
  const problem = validateRange(start, end, minMinutes, date, clock, maxMinutes, notice);
  const valid = problem === "ok";
  // Includes services added for the same time on the review step.
  const rates = usePricingRates();
  const full = fullBill({ ...draft, date, start, end }, null, rates);
  const bill = { ...full.main, total: full.total, tax: full.tax };
  const extraCount = draft.extras?.length ?? 0;
  const copy = draftCopy({ ...draft, date, start, end });
  const minHrs = minMinutes / 60;
  const range = `${fmtDateShort(date)} - ${fmtDateShort(addDaysISO(date, dayCount - 1))}`;
  // Only when the window is billed night hours (a night shift), not a day
  // shift that merely runs past 6 PM.
  const nightNote =
    !fixed && billedNightHours({ ...draft, start, end }) > 0 && (draft.nightRate ?? 0) > 0
      ? `Hours after ${fmtTime(NIGHT_START_MINUTES)} cost ${formatInr(draft.nightRate ?? 0)}/hr extra.`
      : null;

  // On phones the days scroll sideways: bring a day chosen earlier into view.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rowRef.current;
    const chip = row?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!row || !chip) return;
    const x = chip.getBoundingClientRect().left - row.getBoundingClientRect().left;
    if (x + chip.offsetWidth > row.clientWidth) row.scrollLeft = x - 20;
  }, []);

  const next = () => {
    if (!valid) return;
    update({ date, start, end });
    goTo("address");
  };

  const action = (
    <PrimaryButton onClick={next} disabled={!valid} wide>
      Next: address
    </PrimaryButton>
  );

  return (
    <WizardLayout
      current={0}
      title={copy.title}
      crumbs={[
        { label: "Home", href: "/" },
        { label: draft.categoryName, href: categoryHref(draft.categoryId) },
        { label: "Date & time" },
      ]}
      sidebar={
        <SummaryCard
          image={draft.serviceImage}
          fallback={emojiForCategory(draft.categoryName)}
          name={draft.serviceName}
          sub={copy.sub}
          onChange={leave}
          details={[
            week ? { label: "Dates", value: range } : { label: "Date", value: fmtDateLong(date) },
            { label: "Time", value: copy.time },
            ...(fixed ? [] : [{ label: "Duration", value: fmtDuration(minutes) }]),
          ]}
          rows={
            <>
              <BillRow
                label={copy.billLabel(draft.quantity > 1 ? ` × ${draft.quantity}` : "")}
                value={formatInr(bill.subtotal)}
              />
              {extraCount && !week ? (
                <BillRow
                  label={`${extraCount} more service${extraCount === 1 ? "" : "s"}`}
                  value={formatInr(full.extrasBase)}
                />
              ) : null}
              {full.platformFee > 0 ? (
                <BillRow label="Platform fee" value={formatInr(full.platformFee)} />
              ) : null}
              {full.nightCharge > 0 ? (
                <BillRow label={nightChargeLabel(full.nightCharge, rates)} value={formatInr(full.nightCharge)} />
              ) : null}
              <BillRow label={gstLabel(rates)} value={formatInr(bill.tax)} />
            </>
          }
          total={formatInr(bill.total)}
          action={action}
          note="Taxes included. You choose how to pay at the last step."
        />
      }
      bar={{
        total: formatInr(bill.total),
        note: fixed
          ? `${copy.time}, taxes included`
          : week
            ? `for ${dayCount} days, taxes included`
            : `for ${fmtDuration(minutes)}, taxes included`,
        action,
      }}
    >
      <Card className="p-5 sm:p-6">
        <div className="flex items-baseline justify-between gap-3">
          <SectionTitle note={week ? `Pick the first of ${dayCount} days in a row.` : "Bookings open up to a week ahead."}>
            {week ? "Choose a start date" : "Choose a date"}
          </SectionTitle>
          <p className="m-0 whitespace-nowrap text-sm text-gray-500">{monthLabel(date)}</p>
        </div>
        <div
          ref={rowRef}
          className="-mx-5 mt-4 flex snap-x gap-2 overflow-x-auto scroll-pl-5 px-5 pb-1 [-ms-overflow-style:none] scrollbar-none [&::-webkit-scrollbar]:hidden sm:mx-0 sm:grid sm:grid-cols-7 sm:gap-3 sm:overflow-visible sm:px-0 sm:pb-0"
          role="radiogroup"
          aria-label="Booking date"
        >
          {days.map((d, i) => {
            const selected = d.value === date;
            const bookable = canStart(d.value);
            const showMonth = i === 0 || d.day === "1";
            return (
              <button
                key={d.value}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={fmtDateLong(d.value)}
                disabled={!bookable}
                onClick={() => update({ date: d.value })}
                className={`flex h-19.5 w-17 shrink-0 snap-start flex-col items-center justify-center gap-0.75 rounded-2xl border text-gray-900 transition disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto ${
                  selected
                    ? "border-rc-yellow bg-rc-yellow"
                    : "border-gray-200 bg-white hover:border-gray-300"
                }`}
              >
                <span
                  className={`text-[11px] uppercase tracking-wide ${
                    selected ? "text-gray-700" : "text-gray-400"
                  }`}
                >
                  {d.weekday}
                </span>
                <span className="text-[22px] font-bold leading-none tabular-nums">{d.day}</span>
                <span
                  className={`min-h-3.25 text-[10.5px] ${
                    selected ? "text-gray-700" : "text-gray-400"
                  }`}
                >
                  {showMonth ? monthShort(d.value) : ""}
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      {fixed ? (
        <Card className="p-5 sm:p-6">
          <SectionTitle note="The crew arrives at this time.">Choose a start time</SectionTitle>
          <div className="mt-4 max-w-sm">
            <TimeField
              id="start-time"
              label="Start time"
              value={start}
              onChange={(v) => update({ start: v, end: v + minMinutes })}
              options={startOptions}
            />
          </div>
          {!valid ? (
            <Hint error>That start time has passed. Pick a later time.</Hint>
          ) : (
            <p className="m-0 mt-3.5 text-sm text-gray-500" aria-live="polite">
              {fmtDateShort(date)}, crew arrives at{" "}
              <span className="font-semibold text-gray-900">{fmtTime(start)}</span>.
            </p>
          )}
          {valid ? <SlotAvailability draft={draft} date={date} start={start} end={end} /> : null}
        </Card>
      ) : week ? (
        <Card className="p-5 sm:p-6">
          <SectionTitle note="The hours are set by the weekly shift.">Your hours</SectionTitle>
          <p className="m-0 mt-4 text-sm text-gray-500" aria-live="polite">
            <span className="font-semibold text-gray-900">{range}</span>, every day {fmtTime(start)} to{" "}
            {fmtEndTime(end)}.{" "}
            <span className="font-semibold text-gray-900">{fmtDuration(minutes)}</span> a day at {formatInr(rate)} an hour.
          </p>
          {nightNote ? <Hint>{nightNote}</Hint> : null}
        </Card>
      ) : (
      <Card className="p-5 sm:p-6">
        <SectionTitle note={`Minimum ${minHrs} hours, maximum ${maxMinutes / 60} hours. Extend by the hour.`}>
          Set your hours
        </SectionTitle>
        {/* Start and end side by side at every width, joined into one control. */}
        {/* Two tiles side by side at every width; the connector shows from sm up. */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:gap-4">
          <TimeField
            id="start-time"
            label="Start time"
            value={start}
            onChange={(v) => update({ start: v })}
            options={startOptions}
          />
          <div className="hidden place-items-center sm:grid" aria-hidden>
            <span className="grid h-8 w-8 place-items-center rounded-full bg-gray-100 text-gray-500">
              <ChevronGlyph className="h-4 w-4 -rotate-90" />
            </span>
          </div>
          <TimeField
            id="end-time"
            label="End time"
            value={end}
            onChange={(v) => update({ end: v })}
            options={endOptions}
          />
        </div>
        {!valid ? (
          <Hint error>
            {problem === "too-short"
              ? `Minimum booking is ${minHrs} hours. Pick a later end time.`
              : problem === "too-long"
                ? `Maximum booking is ${maxMinutes / 60} hours. Pick an earlier end time.`
                : "That start time has passed. Pick a later time."}
          </Hint>
        ) : (
          <p className="m-0 mt-3.5 text-sm text-gray-500" aria-live="polite">
            {fmtDateShort(date)}, {fmtTime(start)} to {fmtEndTime(end)}.{" "}
            <span className="font-semibold text-gray-900">{fmtDuration(minutes)}</span> at{" "}
            {formatInr(rate)} an hour.
          </p>
        )}
        {valid ? <SlotAvailability draft={draft} date={date} start={start} end={end} /> : null}
        {nightNote ? <Hint>{nightNote}</Hint> : null}
      </Card>
      )}
    </WizardLayout>
  );
}

const SLOT_TONE = {
  good: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  low: "bg-amber-50 text-amber-800 ring-amber-200",
  none: "bg-gray-100 text-gray-700 ring-gray-200",
} as const;

/**
 * How many partners of this trade are free for the chosen slot where the
 * customer is (the "Inventory" feature). Silent while the admin switch is
 * OFF, while loading, and on any failure: the screen then looks as before.
 */
function SlotAvailability({
  draft,
  date,
  start,
  end,
}: {
  draft: BookingDraft;
  date: string;
  start: number;
  end: number;
}) {
  // The address picked for this booking wins; before that, the visitor's location.
  const { coords, loading, detect } = useCurrentLocation();
  const lat = draft.address?.lat ?? coords?.lat;
  const lng = draft.address?.lng ?? coords?.lng;
  const located = lat != null && lng != null;
  // Booking is where the location matters most: ask the browser again once
  // when we still have none (it only prompts if the visitor never answered).
  const asked = useRef(false);
  useEffect(() => {
    if (located || loading || asked.current) return;
    asked.current = true;
    detect();
  }, [located, loading, detect]);
  const query = {
    categoryId: draft.categoryId,
    date,
    start: minutesToClock(start),
    end: minutesToClock(end),
    lat,
    lng,
  };
  const { data } = useQuery({
    queryKey: [...queryKeys.availabilityAt(lat != null && lng != null ? { lat, lng } : null), "slot", query],
    queryFn: () => availabilityApi.public(query),
    staleTime: AVAILABILITY_REFRESH_MS,
    refetchInterval: AVAILABILITY_REFRESH_MS,
    placeholderData: keepPreviousData,
    retry: 1,
  });
  if (!data?.enabled) return null;
  const noun = categoryNoun(draft.categoryName);
  if (!located) {
    return <LocationWarning what={`how many ${noun}s are free for this slot near you`} className="mt-3" />;
  }
  const row = data.categories.find((c) => c.categoryId === draft.categoryId);
  if (!row) return null;
  const line = slotAvailabilityLine(row.schedule, noun);
  return (
    <p
      className={`m-0 mt-3 inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium ring-1 ${SLOT_TONE[line.tone]}`}
      aria-live="polite"
      data-testid="slot-availability"
      data-tone={line.tone}
    >
      <span
        className={`h-2 w-2 shrink-0 rounded-full ${
          line.tone === "good" ? "bg-emerald-500" : line.tone === "low" ? "bg-amber-500" : "bg-gray-400"
        }`}
        aria-hidden
      />
      {line.text}
    </p>
  );
}
