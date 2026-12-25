"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import {
  dispatcherApi,
  queryKeys,
  type WalletTransactionRow,
  type WalletTransactionType,
} from "@/src/api/api";
import { SpinnerIcon } from "@/src/components/icons";
import { classifyLedgerEntry, rupeesOrOwes } from "@/src/lib/wallet-ledger";

/*
 * Full wallet ledger for one partner: every credit and debit, newest first,
 * with the balance after each row so an admin can answer "how did this wallet
 * get to ₹317" without a calculator. Opened from the Partner Wallets table and
 * from the partner detail page, which only shows the last 20 rows inline.
 */

const PAGE_SIZE = 25;

type TypeFilter = WalletTransactionType | "ALL";

const TYPE_TABS: { key: TypeFilter; label: string }[] = [
  { key: "ALL", label: "All" },
  { key: "CREDIT", label: "Credits" },
  { key: "DEBIT", label: "Debits" },
];

function inr(n: number): string {
  return Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

// Ledger times render in IST, the business timezone, whatever the admin's clock.
function istDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function csvEscape(v: string | number | null): string {
  const s = v === null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(name: string, rows: WalletTransactionRow[]) {
  const header = ["Date (IST)", "Type", "Description", "Amount", "Balance after"];
  const lines = rows.map((t) =>
    [
      istDateTime(t.createdAt),
      t.type,
      t.description ?? "",
      t.type === "CREDIT" ? t.amount : -t.amount,
      t.balanceAfter,
    ]
      .map(csvEscape)
      .join(","),
  );
  const blob = new Blob([[header.join(","), ...lines].join("\n")], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/\s+/g, "-").toLowerCase()}-wallet-ledger.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function WalletHistoryModal({
  professionalId,
  onClose,
}: {
  professionalId: number;
  onClose: () => void;
}) {
  const [type, setType] = useState<TypeFilter>("ALL");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);

  const query = { type, from, to, page, limit: PAGE_SIZE };
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: queryKeys.walletTransactions(professionalId, query),
    queryFn: () => dispatcherApi.listWalletTransactions(professionalId, query),
    placeholderData: keepPreviousData,
  });

  const rows = data?.transactions ?? [];
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const setFilter = (fn: () => void) => {
    fn();
    setPage(1);
  };

  // The CSV covers the current filter, not just the page: fetch every row once.
  const [exporting, setExporting] = useState(false);
  const exportCsv = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const all: WalletTransactionRow[] = [];
      for (let p = 1; p <= Math.ceil(total / 100); p++) {
        const res = await dispatcherApi.listWalletTransactions(professionalId, {
          type,
          from,
          to,
          page: p,
          limit: 100,
        });
        all.push(...res.transactions);
      }
      downloadCsv(data.name, all);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />
      <div className="relative z-10 flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl border border-border bg-card shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div>
            <h3 className="text-lg font-semibold text-foreground">Wallet history</h3>
            <p className="mt-0.5 text-sm text-muted-foreground">
              {data ? (
                <>
                  {data.name}
                  {data.mobile ? ` · ${data.mobile}` : ""} · balance{" "}
                  <span
                    className={`font-medium ${data.balance < 0 ? "text-danger" : "text-foreground"}`}
                  >
                    {rupeesOrOwes(data.balance)}
                  </span>
                </>
              ) : (
                "Loading…"
              )}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg px-2 py-1 text-muted-foreground transition hover:bg-accent hover:text-foreground"
          >
            ✕
          </button>
        </div>

        {/* Totals + filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="flex flex-wrap gap-4 text-sm">
            <span className="text-muted-foreground">
              Credited <span className="font-semibold text-success">+₹{inr(data?.totalCredited ?? 0)}</span>
            </span>
            <span className="text-muted-foreground">
              Debited <span className="font-semibold text-danger">−₹{inr(data?.totalDebited ?? 0)}</span>
            </span>
            <span className="text-muted-foreground">
              {total} transaction{total === 1 ? "" : "s"}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-border bg-background p-0.5">
              {TYPE_TABS.map((t) => (
                <button
                  key={t.key}
                  onClick={() => setFilter(() => setType(t.key))}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    type === t.key
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <input
              type="date"
              value={from}
              max={to || undefined}
              onChange={(e) => setFilter(() => setFrom(e.target.value))}
              aria-label="From date"
              className="rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
            />
            <span className="text-xs text-muted-foreground">to</span>
            <input
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => setFilter(() => setTo(e.target.value))}
              aria-label="To date"
              className="rounded-xl border border-border bg-background px-2.5 py-1.5 text-xs text-foreground outline-none focus:border-primary"
            />
            <button
              onClick={exportCsv}
              disabled={!data || total === 0 || exporting}
              className="rounded-xl border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-accent disabled:opacity-50"
            >
              {exporting ? "Exporting…" : "Export CSV"}
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {isLoading ? (
            <div className="flex h-60 items-center justify-center text-muted-foreground">
              <SpinnerIcon className="h-6 w-6" />
            </div>
          ) : isError ? (
            <div className="flex h-60 flex-col items-center justify-center gap-3 text-center">
              <p className="text-muted-foreground">Couldn’t load the ledger.</p>
              <button
                onClick={() => refetch()}
                className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
              >
                Retry
              </button>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex h-60 items-center justify-center text-sm text-muted-foreground">
              {type !== "ALL" || from || to
                ? "No transactions match these filters."
                : "No wallet activity yet."}
            </div>
          ) : (
            <table className={`w-full text-sm ${isFetching ? "opacity-60" : ""}`}>
              <thead className="sticky top-0 bg-card text-left text-xs uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="px-5 py-2.5 font-medium">Date</th>
                  <th className="px-5 py-2.5 font-medium">Description</th>
                  <th className="px-5 py-2.5 text-right font-medium">Amount</th>
                  <th className="px-5 py-2.5 text-right font-medium">Balance after</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((t) => {
                  const kind = classifyLedgerEntry(t.description);
                  const credit = t.type === "CREDIT";
                  return (
                    <tr key={t.walletTransactionId} className="hover:bg-muted/40">
                      <td className="whitespace-nowrap px-5 py-2.5 text-muted-foreground">
                        {istDateTime(t.createdAt)}
                      </td>
                      <td className="px-5 py-2.5 text-foreground">
                        <span
                          title={kind.hint ?? undefined}
                          className={`mr-2 inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            kind.kind === "other"
                              ? credit
                                ? "bg-success/10 text-success"
                                : "bg-danger/10 text-danger"
                              : "bg-muted text-muted-foreground"
                          }`}
                        >
                          {kind.kind === "other" ? (credit ? "Credit" : "Debit") : kind.label}
                        </span>
                        {t.description ?? "—"}
                      </td>
                      <td
                        className={`whitespace-nowrap px-5 py-2.5 text-right font-semibold ${
                          credit ? "text-success" : "text-danger"
                        }`}
                      >
                        {credit ? "+" : "−"}₹{inr(t.amount)}
                      </td>
                      <td
                        className={`whitespace-nowrap px-5 py-2.5 text-right ${
                          t.balanceAfter < 0 ? "font-medium text-danger" : "text-foreground"
                        }`}
                      >
                        {rupeesOrOwes(t.balanceAfter)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination */}
        {pageCount > 1 ? (
          <div className="flex items-center justify-between border-t border-border px-5 py-3 text-sm">
            <span className="text-muted-foreground">
              Page {page} of {pageCount}
            </span>
            <div className="flex gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-accent disabled:opacity-50"
              >
                Previous
              </button>
              <button
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={page >= pageCount}
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-accent disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
