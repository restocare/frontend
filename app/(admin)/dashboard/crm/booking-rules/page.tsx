"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError } from "@/src/api/apiClient";
import {
  bookingRulesApi,
  type BookingCategoryRule,
  type BookingRuleDefaults,
  type BookingRuleOverrides,
  type BookingRulesSnapshot,
} from "@/src/api/api";
import {
  Badge,
  Btn,
  Card,
  EmptyRow,
  Field,
  Notice,
  PageHeader,
  TableShell,
  inputCls,
} from "@/src/components/crm/ui";
import { hasPermission } from "@/src/lib/auth";

/**
 * CRM → Booking Rules. Everything about how long and how soon a customer may
 * book, per category (Chef, Waiter, Housekeeping, …). The customer app reads the
 * same rules (GET /v1/booking-rules): picking a start time sets the end time to
 * start + the category's default length, and the server enforces min/max/notice
 * on every booking regardless of what the app sends.
 */

const QUERY_KEY = ["booking-rules"] as const;

export default function BookingRulesPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => bookingRulesApi.getAll(),
  });

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      <PageHeader
        title="Booking Rules"
        subtitle="Which categories are booked by the hour (Chef, Helpers & Waiter), and how short, how long and how soon such a booking can be. The customer app sets the end time from these; the server enforces them on every booking."
      />
      {error && (
        <Notice kind="error">
          {error instanceof ApiError
            ? error.message
            : "Could not load the booking rules"}
        </Notice>
      )}
      {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {data && (
        <>
          {/* Keyed so a save (or another admin's) re-seeds the form from the server. */}
          <Defaults
            key={JSON.stringify(data.defaults)}
            defaults={data.defaults}
          />
          <HourlyCategories snapshot={data} />
          <Categories snapshot={data} />
        </>
      )}
    </div>
  );
}

/* ─────────────────────────────── helpers ─────────────────────────────── */

const toHours = (m: number | null | undefined) =>
  m == null ? "" : String(m / 60);
const fromHours = (s: string): number | null => {
  const t = s.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 60) : null;
};
const fmtHours = (m: number) => {
  const h = m / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
};
const fmtNotice = (m: number) =>
  m >= 60 && m % 60 === 0 ? `${m / 60} h` : `${m} min`;

function useSaveMutation(onDone: (msg: string) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (fn: () => Promise<BookingRulesSnapshot>) => fn(),
    onSuccess: (snapshot) => {
      qc.setQueryData(QUERY_KEY, snapshot);
      onDone("Saved. The apps pick this up within a minute.");
    },
    onError: (e) => onDone(e instanceof ApiError ? e.message : "Save failed"),
  });
}

/* ─────────────────────────────── defaults ────────────────────────────── */

function Defaults({ defaults }: { defaults: BookingRuleDefaults }) {
  const canManage = hasPermission("booking-rules.manage");
  const [form, setForm] = useState({
    minHours: toHours(defaults.minMinutes),
    maxHours: toHours(defaults.maxMinutes),
    noticeMinutes: String(defaults.noticeMinutes),
    stepMinutes: String(defaults.stepMinutes),
    autoEndTime: defaults.autoEndTime,
  });
  const [notice, setNotice] = useState<{
    kind: "error" | "success";
    text: string;
  } | null>(null);

  const save = useSaveMutation((text) =>
    setNotice({ kind: text.startsWith("Saved") ? "success" : "error", text }),
  );

  const submit = () => {
    const minMinutes = fromHours(form.minHours);
    const maxMinutes = fromHours(form.maxHours);
    const noticeMinutes = Number(form.noticeMinutes);
    const stepMinutes = Number(form.stepMinutes);
    if (minMinutes == null || maxMinutes == null) {
      setNotice({
        kind: "error",
        text: "Shortest and longest booking are required (hours).",
      });
      return;
    }
    if (maxMinutes < minMinutes) {
      setNotice({
        kind: "error",
        text: "The longest booking cannot be shorter than the shortest.",
      });
      return;
    }
    save.mutate(() =>
      bookingRulesApi.updateDefaults({
        minMinutes,
        maxMinutes,
        noticeMinutes: Number.isFinite(noticeMinutes)
          ? noticeMinutes
          : defaults.noticeMinutes,
        stepMinutes: Number.isFinite(stepMinutes)
          ? stepMinutes
          : defaults.stepMinutes,
        autoEndTime: form.autoEndTime,
      }),
    );
  };

  return (
    <Card>
      <div className="border-b border-border px-5 py-4">
        <h2 className="text-base font-semibold text-foreground">Defaults</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Used by every category that has no rule of its own below.
        </p>
      </div>
      <div className="grid gap-4 px-5 py-5 sm:grid-cols-2 lg:grid-cols-4">
        <Field
          label="Shortest booking (hours)"
          hint="A custom window under this is refused."
        >
          <input
            className={inputCls}
            type="number"
            min={0.5}
            max={24}
            step={0.5}
            value={form.minHours}
            disabled={!canManage}
            onChange={(e) => setForm({ ...form, minHours: e.target.value })}
          />
        </Field>
        <Field
          label="Longest booking (hours)"
          hint="A window over this is refused."
        >
          <input
            className={inputCls}
            type="number"
            min={0.5}
            max={24}
            step={0.5}
            value={form.maxHours}
            disabled={!canManage}
            onChange={(e) => setForm({ ...form, maxHours: e.target.value })}
          />
        </Field>
        <Field
          label="Notice (minutes)"
          hint="How far ahead a booking must start."
        >
          <input
            className={inputCls}
            type="number"
            min={0}
            step={15}
            value={form.noticeMinutes}
            disabled={!canManage}
            onChange={(e) =>
              setForm({ ...form, noticeMinutes: e.target.value })
            }
          />
        </Field>
        <Field
          label="Start-time step (minutes)"
          hint="Slot granularity the apps offer."
        >
          <input
            className={inputCls}
            type="number"
            min={5}
            max={240}
            step={5}
            value={form.stepMinutes}
            disabled={!canManage}
            onChange={(e) => setForm({ ...form, stepMinutes: e.target.value })}
          />
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-4">
        <label className="flex items-start gap-3 text-sm text-foreground">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 rounded border-border"
            checked={form.autoEndTime}
            disabled={!canManage}
            onChange={(e) =>
              setForm({ ...form, autoEndTime: e.target.checked })
            }
          />
          <span>
            <span className="font-medium">Auto end time</span>
            <span className="block text-xs text-muted-foreground">
              When the app sends only a start time, end = start + the
              category&apos;s default length. Off: such a booking is refused and
              the customer must pick the hours.
            </span>
          </span>
        </label>
        {canManage && (
          <Btn onClick={submit} busy={save.isPending}>
            Save defaults
          </Btn>
        )}
      </div>
      {notice && (
        <div className="px-5 pb-5">
          <Notice kind={notice.kind}>{notice.text}</Notice>
        </div>
      )}
    </Card>
  );
}

/* ────────────────────────────── categories ───────────────────────────── */

function Categories({ snapshot }: { snapshot: BookingRulesSnapshot }) {
  const canManage = hasPermission("booking-rules.manage");
  const [editing, setEditing] = useState<number | null>(null);
  const [notice, setNotice] = useState<{
    kind: "error" | "success";
    text: string;
  } | null>(null);

  const save = useSaveMutation((text) => {
    setNotice({ kind: text.startsWith("Saved") ? "success" : "error", text });
    if (text.startsWith("Saved")) setEditing(null);
  });

  // Parents first, each followed by its sub-categories, so "Chef" sits above
  // "Indian Curry Chef" and an inherited value is easy to trace.
  // Only categories booked by the hour: the others have fixed variants/slots
  // and no length rule applies to them (toggle them above).
  const hourlyOnly = snapshot.categories.filter((c) => c.effective.hourly);
  const byParent = new Map<number | null, BookingCategoryRule[]>();
  for (const c of hourlyOnly) {
    const list = byParent.get(c.parentId) ?? [];
    list.push(c);
    byParent.set(c.parentId, list);
  }
  const ordered: { row: BookingCategoryRule; depth: number }[] = [];
  const walk = (parentId: number | null, depth: number) => {
    for (const row of byParent.get(parentId) ?? []) {
      ordered.push({ row, depth });
      if (depth < 3) walk(row.categoryId, depth + 1);
    }
  };
  walk(null, 0);
  // Categories whose parent is missing from the list still show up.
  for (const c of hourlyOnly) {
    if (!ordered.some((o) => o.row.categoryId === c.categoryId))
      ordered.push({ row: c, depth: 0 });
  }

  const hasOwn = (o: BookingRuleOverrides) =>
    o.minMinutes != null ||
    o.maxMinutes != null ||
    o.defaultMinutes != null ||
    o.noticeMinutes != null;

  return (
    <Card>
      <div className="border-b border-border px-5 py-4">
        <h2 className="text-base font-semibold text-foreground">
          Hours by category
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Leave a field empty to inherit from the parent category or the
          defaults. The default length is what a start-only booking gets as its
          end time.
        </p>
      </div>
      {notice && (
        <div className="px-5 pt-4">
          <Notice kind={notice.kind}>{notice.text}</Notice>
        </div>
      )}
      <div className="p-5">
        <TableShell
          head={[
            "Category",
            "Shortest",
            "Longest",
            "Default length",
            "Notice",
            "Rule",
            "",
          ]}
        >
          {ordered.length === 0 && (
            <EmptyRow
              cols={7}
              label="No category is booked by the hour yet. Turn one on above."
            />
          )}
          {ordered.map(({ row, depth }) =>
            editing === row.categoryId ? (
              <EditRow
                key={row.categoryId}
                row={row}
                depth={depth}
                busy={save.isPending}
                onCancel={() => setEditing(null)}
                onSave={(body) =>
                  save.mutate(() =>
                    bookingRulesApi.updateCategory(row.categoryId, body),
                  )
                }
              />
            ) : (
              <tr key={row.categoryId} className="border-t border-border">
                <td
                  className="px-4 py-3 text-sm text-foreground"
                  style={{ paddingLeft: 16 + depth * 20 }}
                >
                  {row.name}
                </td>
                <Cell
                  own={row.own.minMinutes}
                  effective={fmtHours(row.effective.minMinutes)}
                />
                <Cell
                  own={row.own.maxMinutes}
                  effective={fmtHours(row.effective.maxMinutes)}
                />
                <Cell
                  own={row.own.defaultMinutes}
                  effective={fmtHours(row.effective.defaultMinutes)}
                />
                <Cell
                  own={row.own.noticeMinutes}
                  effective={fmtNotice(row.effective.noticeMinutes)}
                />
                <td className="px-4 py-3">
                  {hasOwn(row.own) ? (
                    <Badge tone="primary">Own</Badge>
                  ) : (
                    <Badge>Inherited</Badge>
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  {canManage && (
                    <div className="inline-flex gap-2">
                      <Btn
                        small
                        tone="ghost"
                        onClick={() => setEditing(row.categoryId)}
                      >
                        Edit
                      </Btn>
                      {hasOwn(row.own) && (
                        <Btn
                          small
                          tone="danger"
                          busy={save.isPending}
                          onClick={() =>
                            save.mutate(() =>
                              bookingRulesApi.resetCategory(row.categoryId),
                            )
                          }
                        >
                          Reset
                        </Btn>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ),
          )}
        </TableShell>
      </div>
    </Card>
  );
}

/* ─────────────────────────── hourly categories ───────────────────────── */

function HourlyCategories({ snapshot }: { snapshot: BookingRulesSnapshot }) {
  const canManage = hasPermission("booking-rules.manage");
  const [notice, setNotice] = useState<{
    kind: "error" | "success";
    text: string;
  } | null>(null);
  const save = useSaveMutation((text) =>
    setNotice({ kind: text.startsWith("Saved") ? "success" : "error", text }),
  );
  // Top-level categories only: a sub-category follows its parent.
  const parents = snapshot.categories.filter((c) => c.parentId == null);

  return (
    <Card>
      <div className="border-b border-border px-5 py-4">
        <h2 className="text-base font-semibold text-foreground">
          Booked by the hour
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          The customer picks a start and an end time for these, and the hour
          rules below apply. Everything else (cleaning, repairs, pest control)
          is booked as a fixed service or slot and only the notice applies.
        </p>
      </div>
      {notice && (
        <div className="px-5 pt-4">
          <Notice kind={notice.kind}>{notice.text}</Notice>
        </div>
      )}
      <div className="flex flex-wrap gap-2 px-5 py-5">
        {parents.map((c) => {
          const on = c.own.hourly;
          return (
            <button
              key={c.categoryId}
              type="button"
              disabled={!canManage || save.isPending}
              onClick={() =>
                save.mutate(() =>
                  bookingRulesApi.updateCategory(c.categoryId, { hourly: !on }),
                )
              }
              className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                on
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:bg-accent"
              }`}
              aria-pressed={on}
            >
              {on ? "✓ " : ""}
              {c.name}
            </button>
          );
        })}
        {parents.length === 0 && (
          <p className="text-sm text-muted-foreground">No categories yet.</p>
        )}
      </div>
    </Card>
  );
}

function Cell({ own, effective }: { own: number | null; effective: string }) {
  return (
    <td className="px-4 py-3 text-sm">
      <span
        className={
          own != null ? "font-medium text-foreground" : "text-muted-foreground"
        }
      >
        {effective}
      </span>
    </td>
  );
}

function EditRow({
  row,
  depth,
  busy,
  onCancel,
  onSave,
}: {
  row: BookingCategoryRule;
  depth: number;
  busy: boolean;
  onCancel: () => void;
  onSave: (body: BookingRuleOverrides) => void;
}) {
  const [f, setF] = useState({
    min: toHours(row.own.minMinutes),
    max: toHours(row.own.maxMinutes),
    def: toHours(row.own.defaultMinutes),
    notice: row.own.noticeMinutes == null ? "" : String(row.own.noticeMinutes),
  });
  const hoursInput = (key: "min" | "max" | "def", placeholder: string) => (
    <input
      className={`${inputCls} w-24`}
      type="number"
      min={0.5}
      max={24}
      step={0.5}
      placeholder={placeholder}
      value={f[key]}
      onChange={(e) => setF({ ...f, [key]: e.target.value })}
    />
  );
  const submit = () => {
    const noticeTrim = f.notice.trim();
    onSave({
      hourly: row.own.hourly,
      minMinutes: fromHours(f.min),
      maxMinutes: fromHours(f.max),
      defaultMinutes: fromHours(f.def),
      noticeMinutes: noticeTrim === "" ? null : Number(noticeTrim),
    });
  };
  return (
    <tr className="border-t border-border bg-accent/30">
      <td
        className="px-4 py-3 text-sm font-medium text-foreground"
        style={{ paddingLeft: 16 + depth * 20 }}
      >
        {row.name}
      </td>
      <td className="px-4 py-2">
        {hoursInput("min", fmtHours(row.effective.minMinutes))}
      </td>
      <td className="px-4 py-2">
        {hoursInput("max", fmtHours(row.effective.maxMinutes))}
      </td>
      <td className="px-4 py-2">
        {hoursInput("def", fmtHours(row.effective.defaultMinutes))}
      </td>
      <td className="px-4 py-2">
        <input
          className={`${inputCls} w-24`}
          type="number"
          min={0}
          step={15}
          placeholder={String(row.effective.noticeMinutes)}
          value={f.notice}
          onChange={(e) => setF({ ...f, notice: e.target.value })}
        />
      </td>
      <td className="px-4 py-3 text-xs text-muted-foreground">
        hours · minutes for notice
      </td>
      <td className="px-4 py-2 text-right">
        <div className="inline-flex gap-2">
          <Btn small onClick={submit} busy={busy}>
            Save
          </Btn>
          <Btn small tone="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Btn>
        </div>
      </td>
    </tr>
  );
}
