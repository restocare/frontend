"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/src/api/apiClient";
import {
  availabilityApi,
  dispatchApi,
  type AvailabilityBandKey,
  type AvailabilityOverrideMode,
  type AvailabilityQuery,
  type CategoryAvailability,
  type GeofenceRow,
  type UpsertAvailabilityOverride,
} from "@/src/api/api";
import { queryKeys } from "@/src/api/query-keys";
import {
  Badge,
  Btn,
  Card,
  EmptyRow,
  Field,
  Modal,
  Notice,
  PageHeader,
  TableShell,
  inputCls,
} from "@/src/components/crm/ui";
import { hasPermission } from "@/src/lib/auth";

/**
 * CRM → Live Availability (the "Inventory" feature).
 *
 * Three things live here:
 *  1. The Inventory switch. OFF (default) means everything runs exactly as it
 *     did before: no figures for customers, and the old lead rules. ON turns on
 *     the live figures and the one-job-a-day / midnight-aware dispatch rules.
 *  2. The computed figures, with the exact counts the public never sees, for a
 *     chosen zone and schedule window — so the numbers can be checked before
 *     the switch is flipped.
 *  3. Manual overrides per trade and zone: show a fixed count, or hide a trade,
 *     until a chosen time.
 */

const PREVIEW_KEY = ["availability", "preview"] as const;
const OVERRIDES_KEY = ["availability", "overrides"] as const;

type Msg = { kind: "error" | "success"; text: string } | null;
const msgOf = (e: unknown, fallback: string): Msg => ({
  kind: "error",
  text: e instanceof ApiError ? e.message : fallback,
});

export default function AvailabilityPage() {
  const canManage = hasPermission("availability.manage");
  const settings = useQuery({
    queryKey: queryKeys.allocationSettings,
    queryFn: () => dispatchApi.getAllocationSettings(),
  });
  const zones = useQuery({
    queryKey: queryKeys.geofences(""),
    queryFn: () => dispatchApi.listGeofences(),
  });

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        title="Live Availability"
        subtitle="How many partners of each trade are free right now and for a scheduled day. Customers see this as “Available now”, “Only a few left” or “Not available right now”; it never shows a number."
      />
      {settings.error && (
        <Notice kind="error">
          {settings.error instanceof ApiError
            ? settings.error.message
            : "Could not load the Inventory settings"}
        </Notice>
      )}
      {settings.data && (
        <InventorySwitch
          key={`${settings.data.availabilityEnabled}-${settings.data.availabilityStaleMinutes}`}
          enabled={settings.data.availabilityEnabled ?? false}
          staleMinutes={settings.data.availabilityStaleMinutes ?? 240}
          canManage={canManage}
        />
      )}
      <LiveFigures zones={zones.data ?? []} canManage={canManage} />
      <Overrides zones={zones.data ?? []} canManage={canManage} />
    </div>
  );
}

/* ─────────────────────────────── the switch ─────────────────────────────── */

function InventorySwitch({
  enabled,
  staleMinutes,
  canManage,
}: {
  enabled: boolean;
  staleMinutes: number;
  canManage: boolean;
}) {
  const qc = useQueryClient();
  const [on, setOn] = useState(enabled);
  const [stale, setStale] = useState(String(staleMinutes));
  const [msg, setMsg] = useState<Msg>(null);
  const dirty = on !== enabled || Number(stale) !== staleMinutes;
  const staleOk = Number.isInteger(Number(stale)) && Number(stale) >= 5 && Number(stale) <= 1440;

  const save = useMutation({
    mutationFn: () =>
      dispatchApi.updateAllocationSettings({
        availabilityEnabled: on,
        availabilityStaleMinutes: Number(stale),
      }),
    onSuccess: (row) => {
      qc.setQueryData(queryKeys.allocationSettings, row);
      void qc.invalidateQueries({ queryKey: PREVIEW_KEY });
      setMsg({
        kind: "success",
        text: on
          ? "Inventory is ON. Customers now see live availability, and a partner can hold one job a day."
          : "Inventory is OFF. Everything runs as it did before.",
      });
    },
    onError: (e) => setMsg(msgOf(e, "Save failed")),
  });

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div className="max-w-2xl space-y-3">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-semibold text-foreground">Inventory</h2>
            <Badge tone={enabled ? "success" : "muted"}>{enabled ? "ON" : "OFF"}</Badge>
          </div>
          <p className="text-sm text-muted-foreground">
            <strong className="text-foreground">OFF</strong> — nothing changes: no figures for
            customers, leads and accepts work exactly as today.
          </p>
          <p className="text-sm text-muted-foreground">
            <strong className="text-foreground">ON</strong> — the website and the customer app show
            live availability per trade; a partner who already holds a job that day is not rung
            for another and cannot accept one (a night shift blocks the next morning too); open
            leads nobody has taken yet count as demand.
          </p>
        </div>
        <div className="flex flex-col items-end gap-4">
          <label className="flex items-center gap-3 text-sm font-medium text-foreground">
            {on ? "Inventory on" : "Inventory off"}
            <Toggle checked={on} onChange={() => canManage && setOn(!on)} disabled={!canManage} />
          </label>
        </div>
      </div>
      <div className="mt-6 grid gap-5 sm:grid-cols-2">
        <Field
          label="Count a partner as offline after (minutes)"
          hint={`A partner whose app has been silent longer than ${stale || "…"} minutes is left out of the live figures, whatever their duty toggle says. Leads and duty hours keep their own setting (Dispatcher → Auto Allocation).`}
        >
          <input
            type="number"
            min={5}
            max={1440}
            step={5}
            className={inputCls}
            value={stale}
            disabled={!canManage}
            onChange={(e) => setStale(e.target.value)}
          />
        </Field>
        <div className="flex items-end justify-end gap-3">
          {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
          {canManage && (
            <Btn
              onClick={() => save.mutate()}
              busy={save.isPending}
              disabled={!dirty || !staleOk}
            >
              Save
            </Btn>
          )}
        </div>
      </div>
    </Card>
  );
}

function Toggle({
  checked,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
        checked ? "bg-success" : "bg-muted"
      } ${disabled ? "cursor-not-allowed opacity-40" : ""}`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
          checked ? "translate-x-5" : "translate-x-0.5"
        }`}
      />
    </button>
  );
}

/* ─────────────────────────────── live figures ───────────────────────────── */

const bandTone: Record<AvailabilityBandKey, string> = {
  none: "danger",
  few: "warning",
  some: "success",
  many: "success",
};

/** A point inside the zone for the preview: the polygon's centroid. */
function centroid(polygon: { lat: number; lng: number }[]): { lat: number; lng: number } | null {
  if (!polygon.length) return null;
  const sum = polygon.reduce((a, p) => ({ lat: a.lat + p.lat, lng: a.lng + p.lng }), {
    lat: 0,
    lng: 0,
  });
  return { lat: sum.lat / polygon.length, lng: sum.lng / polygon.length };
}

const tomorrowIso = () => {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
};

function LiveFigures({ zones, canManage }: { zones: GeofenceRow[]; canManage: boolean }) {
  const [zoneId, setZoneId] = useState<string>("");
  const [date, setDate] = useState(tomorrowIso);
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("");
  const [editing, setEditing] = useState<{
    categoryId: number;
    name: string;
    geofenceId: number | null;
  } | null>(null);

  const zone = zones.find((z) => String(z.geofenceId) === zoneId) ?? null;
  const point = zone ? centroid(zone.polygon) : null;
  const query: AvailabilityQuery = {
    lat: point?.lat,
    lng: point?.lng,
    date: date || undefined,
    start: start || undefined,
    end: end || undefined,
  };

  const preview = useQuery({
    queryKey: [...PREVIEW_KEY, query],
    queryFn: () => availabilityApi.preview(query),
    refetchInterval: 30_000,
  });

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Live figures</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            What the computation gives right now, with the counts the public never sees. Refreshes
            every 30 seconds.
            {preview.data && !preview.data.enabled && (
              <>
                {" "}
                <span className="font-medium text-warning">
                  Inventory is OFF, so customers are not shown any of this yet.
                </span>
              </>
            )}
          </p>
        </div>
        <Btn tone="ghost" small onClick={() => void preview.refetch()} busy={preview.isFetching}>
          Refresh
        </Btn>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-4">
        <Field label="Zone" hint="Everywhere, or the view from inside one zone.">
          <select className={inputCls} value={zoneId} onChange={(e) => setZoneId(e.target.value)}>
            <option value="">Everywhere</option>
            {zones
              .filter((z) => z.isActive)
              .map((z) => (
                <option key={z.geofenceId} value={z.geofenceId}>
                  {z.name}
                </option>
              ))}
          </select>
        </Field>
        <Field label="Schedule day">
          <input
            type="date"
            className={inputCls}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <Field label="Start">
          <input
            type="time"
            className={inputCls}
            value={start}
            onChange={(e) => setStart(e.target.value)}
          />
        </Field>
        <Field label="End" hint="Blank = start + the trade's default length.">
          <input
            type="time"
            className={inputCls}
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </Field>
      </div>

      {preview.error && (
        <div className="mt-4">
          <Notice kind="error">
            {preview.error instanceof ApiError
              ? preview.error.message
              : "Could not compute the availability"}
          </Notice>
        </div>
      )}

      <div className="mt-5">
        <TableShell
          head={[
            "Trade",
            "Partners",
            "Right now",
            `Scheduled ${date}`,
            "Next free",
            "Source",
            "",
          ]}
        >
          {preview.isLoading && <EmptyRow cols={7} label="Computing…" />}
          {preview.data && preview.data.categories.length === 0 && (
            <EmptyRow cols={7} label="No hourly trades to show." />
          )}
          {preview.data?.categories.map((c) => (
            <FigureRow
              key={c.categoryId}
              c={c}
              canManage={canManage}
              onOverride={() =>
                setEditing({
                  categoryId: c.categoryId,
                  name: c.name,
                  geofenceId: zone?.geofenceId ?? null,
                })
              }
            />
          ))}
        </TableShell>
        {preview.data && (
          <p className="mt-3 text-xs text-muted-foreground">
            Partners = pool / on duty / live (app heard from in the last{" "}
            {preview.data.presenceStaleMinutes} min). Free = live partners with no job that day
            and no night shift running into it; open leads in the window are subtracted.
          </p>
        )}
      </div>

      {editing && (
        <OverrideModal
          initial={{
            categoryId: editing.categoryId,
            geofenceId: editing.geofenceId,
            mode: "MANUAL",
            instantCount: 0,
            scheduleCount: 0,
            nextFreeTime: null,
            note: null,
            validUntil: null,
          }}
          categoryName={editing.name}
          zones={zones}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

function FigureRow({
  c,
  canManage,
  onOverride,
}: {
  c: CategoryAvailability;
  canManage: boolean;
  onOverride: () => void;
}) {
  const k = c.counts;
  return (
    <tr className={c.hidden ? "opacity-60" : ""}>
      <td className="px-4 py-3 text-sm font-medium text-foreground">
        {c.name}
        {c.hidden && (
          <span className="ml-2">
            <Badge tone="muted">Hidden</Badge>
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-sm text-muted-foreground">
        {k.pool} / {k.onDuty} / <span className="font-medium text-foreground">{k.live}</span>
      </td>
      <td className="px-4 py-3 text-sm">
        <div className="flex flex-col gap-1">
          <Badge tone={bandTone[c.instant.band.key]}>{c.instant.band.label}</Badge>
          <span className="text-xs text-muted-foreground">
            {c.instant.slot
              ? `from ${c.instant.slot.time} · ${k.instantFree} free${k.instantPending ? `, ${k.instantPending} open lead${k.instantPending > 1 ? "s" : ""}` : ""}`
              : "too late today"}
          </span>
        </div>
      </td>
      <td className="px-4 py-3 text-sm">
        <div className="flex flex-col gap-1">
          <Badge tone={bandTone[c.schedule.band.key]}>{c.schedule.band.label}</Badge>
          <span className="text-xs text-muted-foreground">
            {c.schedule.start}–{c.schedule.end} · {k.scheduleFree} of {k.scheduleSupply} free
            {k.schedulePending ? `, ${k.schedulePending} open` : ""}
          </span>
        </div>
      </td>
      <td className="px-4 py-3 text-sm text-foreground">
        {c.nextFreeSlot ? `${c.nextFreeSlot.date} ${c.nextFreeSlot.time}` : "—"}
      </td>
      <td className="px-4 py-3 text-sm">
        <Badge tone={c.source === "MANUAL" ? "primary" : "muted"}>
          {c.source === "MANUAL" ? "Manual" : "Computed"}
        </Badge>
      </td>
      <td className="px-4 py-3 text-right">
        {canManage && (
          <Btn tone="ghost" small onClick={onOverride}>
            Override
          </Btn>
        )}
      </td>
    </tr>
  );
}

/* ─────────────────────────────── overrides ──────────────────────────────── */

const fmtWhen = (iso: string | null) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
};

function Overrides({ zones, canManage }: { zones: GeofenceRow[]; canManage: boolean }) {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: OVERRIDES_KEY, queryFn: () => availabilityApi.listOverrides() });
  const [editing, setEditing] = useState<UpsertAvailabilityOverride | "new" | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const preview = useQuery({
    queryKey: [...PREVIEW_KEY, "trades"],
    queryFn: () => availabilityApi.preview({}),
    staleTime: 60_000,
  });
  const trades = useMemo(
    () => (preview.data?.categories ?? []).map((c) => ({ categoryId: c.categoryId, name: c.name })),
    [preview.data],
  );

  const remove = useMutation({
    mutationFn: (overrideId: number) => availabilityApi.deleteOverride(overrideId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: OVERRIDES_KEY });
      void qc.invalidateQueries({ queryKey: PREVIEW_KEY });
      setMsg({ kind: "success", text: "Override removed. The computed figure shows again." });
    },
    onError: (e) => setMsg(msgOf(e, "Could not remove the override")),
  });

  const [now] = useState(() => Date.now());
  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Manual overrides</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Show a fixed figure for a trade, everywhere or in one zone, or hide the trade — until
            a chosen time, or until removed. A zone&apos;s override wins over an everywhere one.
          </p>
        </div>
        {canManage && <Btn onClick={() => setEditing("new")}>Add override</Btn>}
      </div>
      {msg && (
        <div className="mt-4">
          <Notice kind={msg.kind}>{msg.text}</Notice>
        </div>
      )}
      <div className="mt-5">
        <TableShell
          head={["Trade", "Zone", "Mode", "Right now", "Scheduled", "Next free", "Until", "Note", ""]}
        >
          {list.isLoading && <EmptyRow cols={9} label="Loading…" />}
          {list.data && list.data.length === 0 && (
            <EmptyRow cols={9} label="No overrides. Every trade shows its computed figure." />
          )}
          {list.data?.map((o) => {
            const expired = o.validUntil != null && new Date(o.validUntil).getTime() <= now;
            return (
              <tr key={o.overrideId} className={expired ? "opacity-60" : ""}>
                <td className="px-4 py-3 text-sm font-medium text-foreground">{o.category.name}</td>
                <td className="px-4 py-3 text-sm text-foreground">
                  {o.geofence ? (
                    <span className="inline-flex items-center gap-2">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: o.geofence.color }}
                      />
                      {o.geofence.name}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Everywhere</span>
                  )}
                </td>
                <td className="px-4 py-3 text-sm">
                  <Badge
                    tone={o.mode === "HIDDEN" ? "danger" : o.mode === "MANUAL" ? "primary" : "muted"}
                  >
                    {o.mode === "HIDDEN" ? "Hidden" : o.mode === "MANUAL" ? "Manual" : "Auto"}
                  </Badge>
                  {expired && (
                    <span className="ml-2">
                      <Badge tone="muted">Expired</Badge>
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-sm text-foreground">
                  {o.mode === "MANUAL" ? o.instantCount : "—"}
                </td>
                <td className="px-4 py-3 text-sm text-foreground">
                  {o.mode === "MANUAL" ? o.scheduleCount : "—"}
                </td>
                <td className="px-4 py-3 text-sm text-foreground">{o.nextFreeTime ?? "—"}</td>
                <td className="px-4 py-3 text-sm text-muted-foreground">{fmtWhen(o.validUntil)}</td>
                <td className="max-w-xs truncate px-4 py-3 text-sm text-muted-foreground">
                  {o.note ?? ""}
                </td>
                <td className="px-4 py-3 text-right">
                  {canManage && (
                    <div className="inline-flex gap-2">
                      <Btn
                        tone="ghost"
                        small
                        onClick={() =>
                          setEditing({
                            categoryId: o.categoryId,
                            geofenceId: o.geofenceId,
                            mode: o.mode,
                            instantCount: o.instantCount,
                            scheduleCount: o.scheduleCount,
                            nextFreeTime: o.nextFreeTime,
                            note: o.note,
                            validUntil: o.validUntil,
                          })
                        }
                      >
                        Edit
                      </Btn>
                      <Btn
                        tone="danger"
                        small
                        busy={remove.isPending && remove.variables === o.overrideId}
                        onClick={() => {
                          if (window.confirm(`Remove the override for ${o.category.name}?`)) {
                            remove.mutate(o.overrideId);
                          }
                        }}
                      >
                        Remove
                      </Btn>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </TableShell>
      </div>
      {editing && (
        <OverrideModal
          initial={
            editing === "new"
              ? {
                  categoryId: trades[0]?.categoryId ?? 0,
                  geofenceId: null,
                  mode: "MANUAL",
                  instantCount: 0,
                  scheduleCount: 0,
                  nextFreeTime: null,
                  note: null,
                  validUntil: null,
                }
              : editing
          }
          trades={trades}
          zones={zones}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

/** ISO → value for <input type="datetime-local"> in the browser's local time. */
const toLocalInput = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function OverrideModal({
  initial,
  categoryName,
  trades,
  zones,
  onClose,
}: {
  initial: UpsertAvailabilityOverride;
  /** Fixed trade (opened from the figures table). */
  categoryName?: string;
  /** Choosable trades (opened from the overrides card). */
  trades?: { categoryId: number; name: string }[];
  zones: GeofenceRow[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    categoryId: String(initial.categoryId),
    geofenceId: initial.geofenceId == null ? "" : String(initial.geofenceId),
    mode: initial.mode as AvailabilityOverrideMode,
    instantCount: String(initial.instantCount ?? 0),
    scheduleCount: String(initial.scheduleCount ?? 0),
    nextFreeTime: initial.nextFreeTime ?? "",
    note: initial.note ?? "",
    validUntil: toLocalInput(initial.validUntil),
  });
  const [msg, setMsg] = useState<Msg>(null);

  const save = useMutation({
    mutationFn: () =>
      availabilityApi.upsertOverride({
        categoryId: Number(form.categoryId),
        geofenceId: form.geofenceId === "" ? null : Number(form.geofenceId),
        mode: form.mode,
        instantCount: Number(form.instantCount) || 0,
        scheduleCount: Number(form.scheduleCount) || 0,
        nextFreeTime: form.nextFreeTime.trim() || null,
        note: form.note.trim() || null,
        validUntil: form.validUntil ? new Date(form.validUntil).toISOString() : null,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: OVERRIDES_KEY });
      void qc.invalidateQueries({ queryKey: PREVIEW_KEY });
      onClose();
    },
    onError: (e) => setMsg(msgOf(e, "Could not save the override")),
  });

  const manual = form.mode === "MANUAL";
  const valid = Number(form.categoryId) > 0 && (!manual || Number(form.instantCount) >= 0);

  return (
    <Modal title={categoryName ? `Override — ${categoryName}` : "Availability override"} onClose={onClose}>
      <div className="space-y-4">
        {!categoryName && (
          <Field label="Trade">
            <select
              className={inputCls}
              value={form.categoryId}
              onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
            >
              {(trades ?? []).map((t) => (
                <option key={t.categoryId} value={t.categoryId}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Where" hint="A zone's override wins over the everywhere one.">
          <select
            className={inputCls}
            value={form.geofenceId}
            onChange={(e) => setForm({ ...form, geofenceId: e.target.value })}
          >
            <option value="">Everywhere</option>
            {zones.map((z) => (
              <option key={z.geofenceId} value={z.geofenceId}>
                {z.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Mode">
          <select
            className={inputCls}
            value={form.mode}
            onChange={(e) => setForm({ ...form, mode: e.target.value as AvailabilityOverrideMode })}
          >
            <option value="MANUAL">Manual — show the counts below</option>
            <option value="HIDDEN">Hidden — do not show this trade</option>
            <option value="AUTO">Auto — computed figure (same as no override)</option>
          </select>
        </Field>
        {manual && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Free right now" hint="0 = Not available right now; 1–2 = Only a few left; 3–4 = Available; 5+ = 5+ available.">
              <input
                type="number"
                min={0}
                className={inputCls}
                value={form.instantCount}
                onChange={(e) => setForm({ ...form, instantCount: e.target.value })}
              />
            </Field>
            <Field label="Free for a scheduled day">
              <input
                type="number"
                min={0}
                className={inputCls}
                value={form.scheduleCount}
                onChange={(e) => setForm({ ...form, scheduleCount: e.target.value })}
              />
            </Field>
          </div>
        )}
        {manual && (
          <Field label="Next free time (optional)" hint="Shown as the next slot when nobody is free right now, e.g. 14:00.">
            <input
              type="time"
              className={inputCls}
              value={form.nextFreeTime}
              onChange={(e) => setForm({ ...form, nextFreeTime: e.target.value })}
            />
          </Field>
        )}
        <Field label="Valid until (optional)" hint="Blank = until removed. After this time the computed figure shows again.">
          <input
            type="datetime-local"
            className={inputCls}
            value={form.validUntil}
            onChange={(e) => setForm({ ...form, validUntil: e.target.value })}
          />
        </Field>
        <Field label="Note (optional)">
          <input
            type="text"
            className={inputCls}
            maxLength={200}
            placeholder="e.g. Festival week — chefs fully booked"
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </Field>
        {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
        <div className="flex justify-end gap-3 pt-2">
          <Btn tone="ghost" onClick={onClose}>
            Cancel
          </Btn>
          <Btn onClick={() => save.mutate()} busy={save.isPending} disabled={!valid}>
            Save override
          </Btn>
        </div>
      </div>
    </Modal>
  );
}
