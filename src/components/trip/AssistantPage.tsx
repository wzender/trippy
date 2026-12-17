"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, Plus, Send, User } from "lucide-react";
import { api, ApiError } from "@/lib/client/api";
import type { ChangeSetRecord } from "@/lib/services/changeSets";
import { usePrefs } from "../Providers";
import { useToast } from "../Toast";
import { ProposalCard } from "./ProposalCard";
import { useTrip } from "./TripProvider";

interface Msg { id: string; role: "user" | "assistant"; content: string; changeSetIds: string[] }
interface Conv { conversationId: string; messages: Msg[]; proposals: ChangeSetRecord[]; provider: { id: string; label: string; simulated: boolean } }

export function AssistantPage() {
  const { t, locale } = usePrefs();
  const toast = useToast();
  const params = useSearchParams();
  const { tripId, state, canEdit, refresh } = useTrip();
  const [conv, setConv] = useState<Conv | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contextDate, setContextDate] = useState<string | null>(params.get("date"));
  const end = useRef<HTMLDivElement>(null);

  const load = useCallback(async (id?: string) => {
    try {
      setConv(await api<Conv>(`/api/trips/${tripId}/assistant${id ? `?conversationId=${id}` : ""}`));
    } catch (e) { setError((e as Error).message); }
  }, [tripId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- load the latest conversation once
  useEffect(() => { load(); }, [load]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [conv?.messages.length]);

  const day = contextDate ?? state?.days[0]?.date ?? null;

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    setConv((c) => c && { ...c, messages: [...c.messages, { id: "pending", role: "user", content: body, changeSetIds: [] }] });
    setText("");
    try {
      const r = await api<Conv>(`/api/trips/${tripId}/assistant`, {
        body: { text: body, conversationId: conv?.conversationId || null, contextDate: day, locale },
      });
      setConv(r);
    } catch (err) {
      setError((err as Error).message);
      setText(body);
      await load(conv?.conversationId || undefined);
    } finally { setSending(false); }
  }

  async function act(cs: ChangeSetRecord, action: "approve" | "reject" | "undo") {
    setBusyId(cs.id);
    try {
      await api(`/api/trips/${tripId}/change-sets/${cs.id}`, { body: { action } });
      toast({ tone: "ok", title: action === "approve" ? t("it.applied") : action === "undo" ? t("ai.status.undone") : t("ai.status.rejected") });
      await Promise.all([load(conv?.conversationId), refresh()]);
    } catch (err) {
      toast({ tone: "error", title: t("it.blocked"), lines: [err instanceof ApiError ? err.message : (err as Error).message] });
      await load(conv?.conversationId);
    } finally { setBusyId(null); }
  }

  const byId = new Map((conv?.proposals ?? []).map((p) => [p.id, p]));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {conv && <span className="chip bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300">{t("ai.provider", { label: conv.provider.label })}</span>}
          {state && (
            <select className="input w-auto py-1 text-sm" value={day ?? ""} onChange={(e) => setContextDate(e.target.value)} aria-label={t("f.date")}>
              {state.days.map((d) => <option key={d.id} value={d.date}>{t("ai.forDay", { date: d.date })}</option>)}
            </select>
          )}
        </div>
        <button className="btn" onClick={() => setConv((c) => c && { ...c, conversationId: "", messages: [], proposals: [] })}><Plus size={15} />{t("ai.newChat")}</button>
      </div>
      {conv?.provider.simulated && <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-100">{t("ai.simulatedNotice")}</p>}
      {!canEdit && <p className="rounded-lg bg-stone-100 p-2 text-sm text-stone-600 dark:bg-stone-800 dark:text-stone-300">{t("it.viewerHint")}</p>}

      <div className="flex min-h-[40vh] flex-col gap-3">
        {conv && conv.messages.length === 0 && <p className="card p-4 text-sm text-stone-500">{t("ai.empty")}</p>}
        {conv?.messages.map((m) => (
          <div key={m.id} className={`flex gap-2 ${m.role === "user" ? "flex-row-reverse" : ""}`}>
            <span className={`mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${m.role === "user" ? "bg-stone-200 dark:bg-stone-700" : "bg-brand-100 text-brand-700 dark:bg-brand-700/30 dark:text-brand-100"}`}>
              {m.role === "user" ? <User size={15} /> : <Bot size={15} />}
            </span>
            <div className={`flex max-w-[85%] flex-col gap-2 ${m.role === "user" ? "items-end" : ""}`}>
              <div className={`whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${m.role === "user" ? "bg-brand-600 text-white" : "card"}`} dir="auto">{m.content}</div>
              {m.changeSetIds.map((id) => byId.get(id)).filter((p): p is ChangeSetRecord => !!p).map((p) => (
                <ProposalCard key={p.id} cs={p} canEdit={canEdit} busy={busyId === p.id} onAction={(a) => act(p, a)} />
              ))}
            </div>
          </div>
        ))}
        {sending && <p className="text-sm text-stone-500">{t("ai.thinking")}</p>}
        <div ref={end} />
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      <form onSubmit={send} className="sticky bottom-16 flex gap-2 md:bottom-2">
        <textarea className="input min-h-[2.75rem] flex-1 resize-none" rows={1} value={text} dir="auto" placeholder={t("ai.placeholder")}
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <button className="btn-primary" disabled={sending || !text.trim()} type="submit"><Send size={15} />{t("ai.send")}</button>
      </form>
    </div>
  );
}
