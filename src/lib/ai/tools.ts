import type { Database } from "@/lib/db";
import { validateItinerary, sourceLabel } from "@/lib/domain/validation";
import type { TripState } from "@/lib/domain/types";
import { CATEGORIES, TRANSPORT_MODES } from "@/lib/domain/types";
import { getMapProvider } from "@/lib/maps";
import { ChangeError, parseOps, proposeChange } from "@/lib/services/changeSets";
import type { ToolSpec } from "./types";

const itemFieldProps = {
  title: { type: "string" },
  category: { type: "string", enum: [...CATEGORIES] },
  startTime: { type: ["string", "null"], description: "HH:MM, 24-hour, local time of the day" },
  endTime: { type: ["string", "null"], description: "HH:MM, 24-hour" },
  notes: { type: ["string", "null"] },
  admissionFee: { type: ["string", "null"] },
  reservationInfo: { type: ["string", "null"] },
  transportMode: { type: ["string", "null"], enum: [...TRANSPORT_MODES, null], description: "How the traveller gets TO this activity" },
  estTravelMinutes: { type: ["integer", "null"], description: "Estimated minutes to get here from the previous activity" },
  estimatedCost: { type: ["number", "null"] },
  costCurrency: { type: ["string", "null"], description: "ISO 4217, e.g. JPY" },
  priority: { type: "string", enum: ["must", "high", "normal", "low"] },
  status: { type: "string", enum: ["idea", "planned", "booked", "confirmed", "done", "cancelled"] },
  location: {
    type: ["object", "null"],
    properties: { name: { type: "string" }, address: { type: ["string", "null"] }, lat: { type: ["number", "null"] }, lng: { type: ["number", "null"] }, website: { type: ["string", "null"] } },
    required: ["name"],
  },
};

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: "get_itinerary",
    description: "Read the trip itinerary: days, activities with ids, times, lock state, places, opening hours (with source) and scheduling constraints. Optionally limit to one date.",
    inputSchema: { type: "object", properties: { date: { type: "string", description: "YYYY-MM-DD" } } },
  },
  {
    name: "check_issues",
    description: "List current scheduling problems (overlaps, return-to-port deadline, opening hours, missing transport, busy days).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "search_places",
    description: "Search for real places with the configured maps service. Returns nothing when no maps service is configured; never invent places in that case.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string" }, nearItemId: { type: "string", description: "Bias results near this activity's place" } },
      required: ["query"],
    },
  },
  {
    name: "estimate_route",
    description: "Travel time and distance between two activities' places. Without a maps service this returns only a straight-line distance and no time.",
    inputSchema: {
      type: "object",
      properties: { fromItemId: { type: "string" }, toItemId: { type: "string" }, mode: { type: "string", enum: [...TRANSPORT_MODES] } },
      required: ["fromItemId", "toItemId"],
    },
  },
  {
    name: "propose_changes",
    description:
      "Propose itinerary changes. Nothing is applied: the proposal is validated and shown to the traveller, who approves or rejects it. " +
      "Locked activities cannot be changed, moved, deleted or unlocked by you. The result says whether the proposal can be applied and which new problems it would cause; " +
      "if it is blocked, explain why and propose an alternative.",
    inputSchema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "One short sentence describing the change for the traveller" },
        ops: {
          type: "array",
          minItems: 1,
          items: {
            oneOf: [
              { type: "object", properties: { op: { const: "update_item" }, itemId: { type: "string" }, fields: { type: "object", properties: itemFieldProps } }, required: ["op", "itemId", "fields"] },
              { type: "object", properties: { op: { const: "move_item" }, itemId: { type: "string" }, toDate: { type: "string" }, startTime: { type: ["string", "null"] }, endTime: { type: ["string", "null"] } }, required: ["op", "itemId", "toDate"] },
              { type: "object", properties: { op: { const: "create_item" }, date: { type: "string" }, fields: { type: "object", properties: itemFieldProps, required: ["title"] } }, required: ["op", "date", "fields"] },
              { type: "object", properties: { op: { const: "delete_item" }, itemId: { type: "string" } }, required: ["op", "itemId"] },
            ],
          },
        },
      },
      required: ["summary", "ops"],
    },
  },
];

/** Compact view of the trip for the model. Ids are kept so the model can refer to activities. */
export function itineraryForModel(state: TripState, date?: string) {
  const locs = new Map(state.locations.map((l) => [l.id, l]));
  return {
    trip: { name: state.trip.name, startDate: state.trip.startDate, endDate: state.trip.endDate, currency: state.trip.defaultCurrency, timezone: state.trip.defaultTimezone, yourAccess: state.trip.role },
    days: state.days.filter((d) => !date || d.date === date).map((d) => ({
      date: d.date,
      title: d.title,
      activities: state.items.filter((i) => i.dayId === d.id).map((i) => {
        const l = i.locationId ? locs.get(i.locationId) : undefined;
        return {
          id: i.id, title: i.title, category: i.category, start: i.startTime, end: i.endTime,
          locked: i.isLocked, lockReason: i.lockReason, anchor: i.anchor,
          transportMode: i.transportMode, estTravelMinutes: i.estTravelMinutes, priority: i.priority, status: i.status,
          notes: i.notes, admissionFee: i.admissionFee,
          place: l ? {
            name: l.name, address: l.address, lat: l.lat, lng: l.lng, coordinatesSource: l.coordinatesSource,
            openingHours: l.openingHours, openingHoursSource: sourceLabel(l),
          } : null,
        };
      }),
    })),
    constraints: state.constraints.map((c) => ({ kind: c.kind, params: c.params, hard: c.isHard, description: c.description, date: state.days.find((d) => d.id === c.dayId)?.date ?? "all days" })),
  };
}

export interface ToolRunContext {
  db: Database;
  userId: string;
  tripId: string;
  conversationId: string;
  loadState(): Promise<TripState>;
  /** Proposals made during this turn, so the reply can show them. */
  proposalIds: string[];
}

export async function runTool(ctx: ToolRunContext, name: string, input: unknown): Promise<string> {
  const args = (input ?? {}) as Record<string, unknown>;
  try {
    switch (name) {
      case "get_itinerary":
        return JSON.stringify(itineraryForModel(await ctx.loadState(), typeof args.date === "string" ? args.date : undefined));
      case "check_issues": {
        const issues = validateItinerary(await ctx.loadState());
        return JSON.stringify(issues.map((i) => ({ severity: i.severity, code: i.code, message: i.message, date: i.date, itemIds: i.itemIds })));
      }
      case "search_places": {
        const maps = getMapProvider();
        if (!maps.configured) return JSON.stringify({ configured: false, results: [], note: "No maps service is configured. Do not invent places; tell the traveller." });
        const state = await ctx.loadState();
        const near = typeof args.nearItemId === "string" ? placeOf(state, args.nearItemId) : undefined;
        return JSON.stringify({ configured: true, source: maps.label, results: await maps.searchPlaces(String(args.query ?? ""), near ?? undefined) });
      }
      case "estimate_route": {
        const state = await ctx.loadState();
        const from = placeOf(state, String(args.fromItemId));
        const to = placeOf(state, String(args.toItemId));
        if (!from || !to) return JSON.stringify({ error: "One of these activities has no coordinates." });
        return JSON.stringify(await getMapProvider().route(from, to, String(args.mode ?? "drive")));
      }
      case "propose_changes": {
        const ops = parseOps(args.ops);
        const summary = String(args.summary ?? "Assistant suggestion").slice(0, 300);
        const r = await proposeChange(ctx.db, ctx.userId, ctx.tripId, ops, summary, ctx.conversationId);
        ctx.proposalIds.push(r.id);
        const v = r.validation;
        return JSON.stringify({
          proposalId: r.id,
          status: v.canApply ? "shown to the traveller for approval" : "blocked: cannot be applied",
          blockingProblems: [...v.opErrors, ...v.introduced.filter((i) => i.severity === "error")].map((i) => i.message),
          newWarnings: v.introduced.filter((i) => i.severity !== "error").map((i) => i.message),
          resolvedProblems: v.resolved.map((i) => i.message),
        });
      }
      default:
        return JSON.stringify({ error: `Unknown tool ${name}` });
    }
  } catch (e) {
    if (e instanceof ChangeError) return JSON.stringify({ error: e.message });
    throw e;
  }
}

function placeOf(state: TripState, itemId: string) {
  const item = state.items.find((i) => i.id === itemId);
  const loc = item?.locationId ? state.locations.find((l) => l.id === item.locationId) : undefined;
  return loc && loc.lat != null && loc.lng != null ? { lat: loc.lat, lng: loc.lng } : null;
}

export function systemPrompt(state: TripState, contextDate: string | null, locale: string, providerNote: string) {
  return [
    "You are the planning assistant inside trippy., a collaborative travel planner. You help a small group plan their trip.",
    `Trip: ${state.trip.name}. Your access: ${state.trip.role}. The traveller is looking at ${contextDate ?? "the whole trip"}.`,
    `Reply in ${locale === "he" ? "Hebrew" : "English"}, briefly and plainly. Times are local to the trip, 24-hour HH:MM.`,
    "Use get_itinerary before changing anything, and refer to activities by their id in tool calls.",
    "To change the itinerary, call propose_changes. Changes are never applied by you: the traveller sees a preview and approves or rejects it. Say that in your reply.",
    "Locked activities (locked: true) are fixed commitments such as cruise arrival and departure. Never propose changing, moving, deleting or unlocking them. If a request would break one, or a hard constraint such as the return-to-port deadline, explain the conflict and propose an alternative that fits.",
    "Do not invent opening hours, travel times, prices or places. Say where a fact comes from and whether it is verified. If a maps tool says it is not configured, say so.",
    "If a proposal comes back blocked, tell the traveller why and offer a version that works.",
    providerNote,
  ].filter(Boolean).join("\n");
}
