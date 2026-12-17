import { getAiProvider } from "@/lib/ai/assistant";
import { getDb } from "@/lib/db";
import { getMapProvider } from "@/lib/maps";
import { signInMode } from "@/lib/auth/session";
import { realtimeMode } from "@/lib/realtime/bus";
import { lastChecks } from "@/lib/serviceChecks";

/** What is really connected right now, so the UI never presents a mock as operational. */
export async function getServiceStatus() {
  const ai = getAiProvider();
  const maps = getMapProvider();
  const db = getDb();
  const checks = await lastChecks(db).catch(() => ({}) as Awaited<ReturnType<typeof lastChecks>>);
  const rt = realtimeMode();
  return {
    database: { kind: db.kind, label: db.label },
    ai: { id: ai.id, label: ai.label, simulated: ai.simulated, note: ai.fallbackReason ?? null, lastCheck: checks.ai ?? null },
    maps: { id: maps.id, label: maps.label, configured: maps.configured, browserEmbed: !!process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY, lastCheck: checks.maps ?? null },
    realtime: { kind: ({ sse: "in-process", live: "live", poll: "polling" } as const)[rt], multiInstance: rt !== "sse" },
    auth: { kind: ({ google: "google", local: "local-demo", password: "shared-password", off: "none" } as const)[signInMode()] },
  };
}
