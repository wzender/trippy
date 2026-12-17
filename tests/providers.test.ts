import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAnthropicProvider } from "@/lib/ai/providers/anthropic";
import { TOOL_SPECS } from "@/lib/ai/tools";
import { createGoogleMapProvider } from "@/lib/maps/google";
import { lastChecks, runServiceCheck } from "@/lib/serviceChecks";
import type { Database } from "@/lib/db";
import { freshDb, OWNER, state } from "./helpers";

/**
 * The outside services, tested against fakes of their HTTP APIs (no keys, no network): the exact
 * requests trippy. sends and how it reads the answers. The owner's "Test connection" buttons in
 * Settings check the real services with the real keys on the live site.
 */

interface Captured { url: string; headers: Headers; body: Record<string, unknown> }

function fakeFetch(answers: ((req: Captured) => { status?: number; body: unknown })[]) {
  const seen: Captured[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const url = req ? req.url : String(input);
    const headers = new Headers(req ? req.headers : init?.headers);
    const raw = req ? await req.text() : String(init?.body ?? "");
    const c: Captured = { url, headers, body: raw ? (JSON.parse(raw) as Record<string, unknown>) : {} };
    seen.push(c);
    const next = answers.shift();
    if (!next) throw new Error(`unexpected request to ${url}`);
    const a = next(c);
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { "content-type": "application/json", "request-id": "req_test" } });
  }) as unknown as typeof fetch;
  return { fn, seen };
}

const msg = (content: unknown[], stop_reason: string) => ({
  id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason, stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 },
});

describe("Anthropic assistant adapter", () => {
  let ctx: Awaited<ReturnType<typeof state>>;
  let db: Database;
  beforeAll(async () => { db = await freshDb(); ctx = await state(db); });
  afterAll(async () => { await db.close(); });

  const input = (runTool: (name: string, input: unknown) => Promise<string>) => ({
    system: "You plan trips.",
    history: [{ role: "user" as const, content: "Move lunch to 13:00" }],
    tools: TOOL_SPECS,
    runTool,
    context: { state: ctx, contextDate: null, locale: "en" },
  });

  it("sends the model, tools, effort and refusal fallback, and runs the tool loop", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig-1" };
    const { fn, seen } = fakeFetch([
      () => ({ body: msg([thinking, { type: "text", text: "Checking." }, { type: "tool_use", id: "tu_1", name: TOOL_SPECS[0].name, input: { a: 1 } }], "tool_use") }),
      () => ({ body: msg([{ type: "text", text: "Done: lunch is at 13:00." }], "end_turn") }),
    ]);
    const calls: unknown[] = [];
    const p = createAnthropicProvider("sk-test", { fetch: fn, maxRetries: 0, model: "claude-opus-5-5" });
    const reply = await p.respond(input(async (name, i) => { calls.push([name, i]); return JSON.stringify({ ok: true }); }));

    expect(reply).toBe("Done: lunch is at 13:00.");
    expect(calls).toEqual([[TOOL_SPECS[0].name, { a: 1 }]]);
    expect(seen).toHaveLength(2);
    const [first, second] = seen;
    expect(first.url).toMatch(/\/v1\/messages(\?beta=true)?$/);
    expect(first.headers.get("x-api-key") ?? first.headers.get("authorization")).toMatch(/^(Bearer )?sk-test$/);
    expect(first.headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(first.body.model).toBe("claude-opus-5-5");
    expect(first.body.fallbacks).toBe("default");
    expect(first.body.output_config).toEqual({ effort: "medium" });
    expect(first.body.thinking).toBeUndefined(); // always on for this model; never sent as disabled
    expect(first.body.tool_choice).toBeUndefined(); // forced tool choice is refused by this model
    expect((first.body.tools as { name: string; input_schema: unknown }[]).map((t) => t.name)).toEqual(TOOL_SPECS.map((t) => t.name));
    // The assistant turn goes back unchanged (thinking block included), followed by the tool result.
    const msgs = second.body.messages as { role: string; content: { type: string; tool_use_id?: string; signature?: string }[] }[];
    expect(msgs).toHaveLength(3);
    expect(msgs[1].content[0]).toMatchObject({ type: "thinking", signature: "sig-1" });
    expect(msgs[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
  });

  it("passes a failing tool back as an error result", async () => {
    const { fn, seen } = fakeFetch([
      () => ({ body: msg([{ type: "tool_use", id: "tu_9", name: TOOL_SPECS[0].name, input: {} }], "tool_use") }),
      () => ({ body: msg([{ type: "text", text: "That didn't work." }], "end_turn") }),
    ]);
    const p = createAnthropicProvider("sk-test", { fetch: fn, maxRetries: 0 });
    await p.respond(input(async () => { throw new Error("no such item"); }));
    const last = (seen[1].body.messages as { content: { is_error?: boolean; content?: string }[] }[])[2].content[0];
    expect(last.is_error).toBe(true);
    expect(last.content).toContain("no such item");
  });

  it("answers politely when the request is declined", async () => {
    const { fn } = fakeFetch([() => ({ body: msg([], "refusal") })]);
    const p = createAnthropicProvider("sk-test", { fetch: fn, maxRetries: 0 });
    expect(await p.respond(input(async () => ""))).toMatch(/can't help/);
  });

  it("surfaces an invalid key as an error", async () => {
    const { fn } = fakeFetch([() => ({ status: 401, body: { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } } })]);
    const p = createAnthropicProvider("sk-bad", { fetch: fn, maxRetries: 0 });
    await expect(p.respond(input(async () => ""))).rejects.toThrow(/invalid x-api-key|401/);
  });
});

describe("Google Maps adapter", () => {
  it("searches places with the key and field mask, near the given point", async () => {
    const { fn, seen } = fakeFetch([() => ({
      body: { places: [
        { id: "p1", displayName: { text: "Omaezaki Lighthouse" }, formattedAddress: "Omaezaki, Shizuoka", location: { latitude: 34.6, longitude: 138.22 }, rating: 4.3, websiteUri: "https://example.org", currentOpeningHours: { openNow: true } },
        { id: "p2", displayName: { text: "No location" } },
      ] },
    })]);
    const maps = createGoogleMapProvider("maps-key", fn);
    const r = await maps.searchPlaces("lighthouse", { lat: 34.59, lng: 138.22 });
    expect(r).toEqual([{ name: "Omaezaki Lighthouse", address: "Omaezaki, Shizuoka", lat: 34.6, lng: 138.22, providerPlaceId: "p1", rating: 4.3, openNow: true, website: "https://example.org" }]);
    expect(seen[0].url).toBe("https://places.googleapis.com/v1/places:searchText");
    expect(seen[0].headers.get("x-goog-api-key")).toBe("maps-key");
    expect(seen[0].headers.get("x-goog-fieldmask")).toContain("places.location");
    expect(seen[0].body).toMatchObject({ textQuery: "lighthouse", locationBias: { circle: { center: { latitude: 34.59, longitude: 138.22 } } } });
  });

  it("asks Routes for the right travel mode and rounds the duration up", async () => {
    const { fn, seen } = fakeFetch([() => ({ body: { routes: [{ duration: "761s", distanceMeters: 5200 }] } })]);
    const r = await createGoogleMapProvider("k", fn).route({ lat: 1, lng: 2 }, { lat: 3, lng: 4 }, "walk");
    expect(r).toMatchObject({ durationMinutes: 13, distanceMeters: 5200, quality: "provider" });
    expect(seen[0].url).toBe("https://routes.googleapis.com/directions/v2:computeRoutes");
    expect(seen[0].body).toMatchObject({ travelMode: "WALK", origin: { location: { latLng: { latitude: 1, longitude: 2 } } } });
  });

  it("passes on Google's own reason when a request is refused", async () => {
    const { fn } = fakeFetch([() => ({ status: 403, body: { error: { code: 403, message: "Places API (New) has not been used in project 123", status: "PERMISSION_DENIED" } } })]);
    await expect(createGoogleMapProvider("k", fn).searchPlaces("x")).rejects.toThrow(/403: Places API \(New\) has not been used/);
  });
});

describe("Test connection (Settings)", () => {
  let db: Database;
  const saved = { ...process.env };
  beforeAll(async () => {
    db = await freshDb();
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.AI_PROVIDER;
    delete process.env.GOOGLE_MAPS_API_KEY;
  });
  afterAll(async () => { process.env = saved; await db.close(); });

  it("records a clear failure when a key isn't set", async () => {
    const ai = await runServiceCheck(db, "ai", OWNER);
    expect(ai.ok).toBe(false);
    expect(ai.detail).toMatch(/ANTHROPIC_API_KEY/);
    const maps = await runServiceCheck(db, "maps", OWNER);
    expect(maps.ok).toBe(false);
    expect(maps.detail).toMatch(/GOOGLE_MAPS_API_KEY/);
    const last = await lastChecks(db);
    expect(last.ai?.ok).toBe(false);
    expect(last.maps?.detail).toMatch(/GOOGLE_MAPS_API_KEY/);
  });
});
