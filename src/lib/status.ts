import { getAiProvider } from "@/lib/ai/assistant";
import { getDb } from "@/lib/db";
import { getMapProvider } from "@/lib/maps";
import { signInMode } from "@/lib/auth/session";
import { realtimeMode } from "@/lib/realtime/bus";

/** What is really connected right now, so the UI never presents a mock as operational. */
export function getServiceStatus() {
  const ai = getAiProvider();
  const maps = getMapProvider();
  const db = getDb();
  return {
    database: { kind: db.kind, label: db.label },
    ai: { id: ai.id, label: ai.label, simulated: ai.simulated, note: ai.fallbackReason ?? null, liveTested: false },
    maps: { id: maps.id, label: maps.label, configured: maps.configured, browserEmbed: !!process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY, liveTested: false },
    realtime: realtimeMode() === "sse" ? { kind: "in-process", multiInstance: false } : { kind: "polling", multiInstance: true },
    auth: { kind: { local: "local-demo", password: "shared-password", off: "none" }[signInMode()] },
  };
}
