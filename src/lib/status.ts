import { getAiProvider } from "@/lib/ai/assistant";
import { getDb } from "@/lib/db";
import { getMapProvider } from "@/lib/maps";

/** What is really connected right now, so the UI never presents a mock as operational. */
export function getServiceStatus() {
  const ai = getAiProvider();
  const maps = getMapProvider();
  const db = getDb();
  return {
    database: { kind: db.kind, label: db.label },
    ai: { id: ai.id, label: ai.label, simulated: ai.simulated, note: ai.fallbackReason ?? null, liveTested: false },
    maps: { id: maps.id, label: maps.label, configured: maps.configured, browserEmbed: !!process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY, liveTested: false },
    realtime: { kind: "in-process", multiInstance: false },
    auth: { kind: db.kind === "pglite" ? "local-demo" : "none" },
  };
}
