"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client/api";
import { useT } from "./Providers";

export function AcceptInvite({ token }: { token: string }) {
  const t = useT();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4">
      <h1 className="text-4xl font-bold tracking-tight text-brand-600">trippy.</h1>
      <div className="card mt-6 p-5">
        <h2 className="mb-3 text-lg font-semibold">{t("invite.title")}</h2>
        <button className="btn-primary" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            const r = await api<{ tripId: string }>("/api/invites/accept", { body: { token } });
            router.push(`/trips/${r.tripId}/itinerary`);
          } catch (e) { setError((e as Error).message); setBusy(false); }
        }}>{t("invite.accept")}</button>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
      </div>
    </main>
  );
}
