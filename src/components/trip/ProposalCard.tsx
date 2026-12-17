"use client";

import { Check, Undo2, X } from "lucide-react";
import type { ChangeSetRecord } from "@/lib/services/changeSets";
import { usePrefs } from "../Providers";
import { IssueList } from "./ui";

const FIELDS = ["date", "startTime", "endTime", "title", "category", "locked", "status"];

function describe(before: Record<string, unknown> | null, after: Record<string, unknown> | null): string {
  if (!before && after) return `${after.date ?? ""} ${after.startTime ?? ""}${after.endTime ? `–${after.endTime}` : ""}`.trim();
  if (before && !after) return `${before.date ?? ""} ${before.startTime ?? ""}${before.endTime ? `–${before.endTime}` : ""}`.trim();
  if (!before || !after) return "";
  const parts: string[] = [];
  const time = (v: Record<string, unknown>) => `${v.startTime ?? "—"}${v.endTime ? `–${v.endTime}` : ""}`;
  if (before.date !== after.date) parts.push(`${before.date} → ${after.date}`);
  if (before.startTime !== after.startTime || before.endTime !== after.endTime) parts.push(`${time(before)} → ${time(after)}`);
  for (const f of FIELDS.slice(3)) if (before[f] !== after[f]) parts.push(`${f}: ${String(before[f] ?? "—")} → ${String(after[f] ?? "—")}`);
  return parts.join(" · ");
}

const STATUS_STYLE: Record<ChangeSetRecord["status"], string> = {
  proposed: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  applied: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  rejected: "bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300",
  undone: "bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300",
  superseded: "bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300",
  failed: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-100",
};

export function ProposalCard({ cs, canEdit, busy, onAction, heading }: {
  cs: ChangeSetRecord; canEdit: boolean; busy: boolean; onAction(action: "approve" | "reject" | "undo"): void; heading?: string | null;
}) {
  const { t } = usePrefs();
  const v = cs.validation;
  const errors = [...(v.opErrors ?? []), ...(v.introduced ?? []).filter((i) => i.severity === "error")];
  const warnings = (v.introduced ?? []).filter((i) => i.severity !== "error");
  return (
    <div className="card border-s-4 border-s-brand-500 p-3 text-sm">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">{heading === undefined ? t("ai.proposal") : heading}</span>
        <span className={`chip ${STATUS_STYLE[cs.status]}`}>{t(`ai.status.${cs.status}`)}</span>
      </div>
      <p className="mb-2">{cs.summary}</p>
      <ul className="mb-2 flex flex-col gap-1">
        {(v.previews ?? []).map((p) => (
          <li key={p.index} className="rounded-md bg-stone-50 px-2 py-1 dark:bg-stone-800/60">
            <span className="font-medium">{t(`op.${p.op}`)}:</span> {p.title}
            <span className="ms-1 text-stone-500" dir="ltr">{describe(p.before, p.after)}</span>
          </li>
        ))}
      </ul>
      {errors.length > 0 && <div className="mb-2"><p className="mb-1 text-xs font-semibold text-red-700">{t("ai.blocked")}</p><IssueList issues={errors} compact /></div>}
      {warnings.length > 0 && <div className="mb-2"><p className="mb-1 text-xs font-semibold text-amber-700">{t("ai.newProblems")}</p><IssueList issues={warnings} compact /></div>}
      {(v.resolved ?? []).length > 0 && <div className="mb-2"><p className="mb-1 text-xs font-semibold text-emerald-700">{t("ai.fixes")}</p><IssueList issues={v.resolved} compact /></div>}
      {canEdit && cs.status === "proposed" && (
        <div className="flex gap-2">
          <button className="btn-primary" disabled={busy || !v.canApply} onClick={() => onAction("approve")}><Check size={15} />{t("ai.approve")}</button>
          <button className="btn" disabled={busy} onClick={() => onAction("reject")}><X size={15} />{t("ai.reject")}</button>
        </div>
      )}
      {canEdit && cs.status === "applied" && (
        <button className="btn" disabled={busy} onClick={() => onAction("undo")}><Undo2 size={15} />{t("hist.undo")}</button>
      )}
    </div>
  );
}
