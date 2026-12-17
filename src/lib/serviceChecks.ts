import { getAiProvider } from "@/lib/ai/assistant";
import { TOOL_SPECS } from "@/lib/ai/tools";
import type { Database } from "@/lib/db";
import { getMapProvider } from "@/lib/maps";
import { loadTripState } from "@/lib/services/repo";
import { DEMO_TRIP_ID } from "@/lib/services/seed";

export type CheckedService = "ai" | "maps";

export interface CheckResult {
  service: CheckedService;
  ok: boolean;
  detail: string;
  checkedAt: string;
}

/**
 * Sends one small real request to the outside service with the keys this server has, so the owner
 * can see that the assistant and maps really work, without the keys ever leaving the server.
 * The result is stored and shown in Settings.
 */
export async function runServiceCheck(db: Database, service: CheckedService, userId: string): Promise<CheckResult> {
  const started = Date.now();
  let ok = false;
  let detail: string;
  try {
    detail = service === "ai" ? await checkAi(db, userId) : await checkMaps();
    ok = true;
  } catch (e) {
    detail = (e as Error).message.slice(0, 300) || "Unknown error";
  }
  if (ok) detail = `${detail} (${((Date.now() - started) / 1000).toFixed(1)} s)`;
  const rows = await db.asService((sql) =>
    sql.query<{ checked_at: Date | string }>(
      `insert into public.service_checks (service, ok, detail, checked_by) values ($1, $2, $3, $4)
       on conflict (service) do update set ok = excluded.ok, detail = excluded.detail, checked_by = excluded.checked_by, checked_at = now()
       returning checked_at`,
      [service, ok, detail, userId]));
  return { service, ok, detail, checkedAt: iso(rows[0].checked_at) };
}

async function checkAi(db: Database, userId: string): Promise<string> {
  const provider = getAiProvider();
  if (provider.simulated) {
    throw new Error(provider.fallbackReason ?? "No AI key is set (ANTHROPIC_API_KEY), so the offline demo assistant is answering.");
  }
  // The same request shape the assistant uses, with every real tool, so a tool the API rejects shows up here.
  const state = await db.asUser(userId, (sql) => loadTripState(sql, DEMO_TRIP_ID)).catch(() => null);
  const reply = await provider.respond({
    system: "This is an automated connection test from the trippy. settings page. Do not call any tools.",
    history: [{ role: "user", content: "Connection test. Reply with exactly the word OK and nothing else." }],
    tools: TOOL_SPECS,
    runTool: async () => { throw new Error("Tools are not available during a connection test"); },
    context: { state: state!, contextDate: null, locale: "en" },
  });
  const said = reply.trim().slice(0, 60);
  if (!said) throw new Error(`${provider.label} answered with nothing`);
  return `${provider.label} answered "${said}"`;
}

async function checkMaps(): Promise<string> {
  const maps = getMapProvider();
  if (!maps.configured) throw new Error("GOOGLE_MAPS_API_KEY isn't set, so place search and travel times are off.");
  const cape = { lat: 34.5951, lng: 138.2263 };
  const port = { lat: 34.6177, lng: 138.2188 };
  const places = await maps.searchPlaces("Omaezaki Lighthouse", cape);
  if (!places.length) throw new Error("Places search answered but found nothing for a known place (Omaezaki Lighthouse)");
  const route = await maps.route(port, cape, "drive");
  if (route.durationMinutes == null) throw new Error(`Places works, but Routes found no drive between two known points: ${route.note}`);
  return `Places found "${places[0].name}"; Routes gives a ${route.durationMinutes}-minute drive from Omaezaki Port`;
}

export async function lastChecks(db: Database): Promise<Partial<Record<CheckedService, CheckResult>>> {
  const rows = await db.asService((sql) =>
    sql.query<{ service: CheckedService; ok: boolean; detail: string; checked_at: Date | string }>(
      `select service, ok, detail, checked_at from public.service_checks`));
  return Object.fromEntries(rows.map((r) => [r.service, { service: r.service, ok: r.ok, detail: r.detail, checkedAt: iso(r.checked_at) }]));
}

const iso = (v: Date | string) => new Date(v).toISOString();
