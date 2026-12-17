import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGliteDatabase } from "@/lib/db/pglite";
import { getAiProvider, sendAssistantMessage } from "@/lib/ai/assistant";
import { runTool, type ToolRunContext } from "@/lib/ai/tools";
import { approveChange } from "@/lib/services/changeSets";
import { byTitle, EDITOR, freshDb, OWNER, state, TRIP, VIEWER } from "./helpers";

let db: PGliteDatabase;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });
beforeEach(() => { delete process.env.AI_PROVIDER; delete process.env.ANTHROPIC_API_KEY; delete process.env.OPENAI_API_KEY; });

const ask = (text: string, user = OWNER) => sendAssistantMessage(db, user, TRIP, { text, contextDate: "2027-04-12" });

describe("assistant (offline demo provider)", () => {
  it("uses the clearly labelled simulated assistant when no key is set", () => {
    const p = getAiProvider();
    expect(p.simulated).toBe(true);
    expect(p.label).toMatch(/simulated/);
    process.env.AI_PROVIDER = "anthropic";
    expect(getAiProvider().fallbackReason).toMatch(/ANTHROPIC_API_KEY/);
  });

  it("proposes a change without applying it, and applies it only on approval", async () => {
    const r = await ask("Move lunch 30 minutes later");
    expect(r.proposals).toHaveLength(1);
    const p = r.proposals[0];
    expect([p.source, p.status]).toEqual(["ai", "proposed"]);
    expect(p.validation.introduced.map((i) => i.code)).toContain("overlap");
    expect(byTitle(await state(db), "Lunch").startTime).toBe("12:00");
    expect(r.messages.at(-1)?.content).toMatch(/approve or reject/);
    await approveChange(db, OWNER, TRIP, p.id);
    expect(byTitle(await state(db), "Lunch").startTime).toBe("12:30");
  });

  it("explains instead of applying when a request breaks the return-to-port deadline", async () => {
    const r = await ask("Move Marine Park to 14:45");
    const p = r.proposals.at(-1)!;
    expect(p.validation.canApply).toBe(false);
    expect(r.messages.at(-1)?.content).toMatch(/can't be applied.*15:00/s);
    await expect(approveChange(db, OWNER, TRIP, p.id)).rejects.toThrow();
  });

  it("cannot touch a locked event", async () => {
    const r = await ask("Move cruise departure to 17:00");
    expect(r.proposals.at(-1)?.validation.canApply).toBe(false);
    expect(r.messages.at(-1)?.content).toMatch(/locked/i);
    expect(byTitle(await state(db), "Cruise departure").startTime).toBe("16:00");
  });

  it("adds an activity on the day in view", async () => {
    const r = await ask("Add coffee break at 14:20 for 15 minutes", EDITOR);
    const op = r.proposals.at(-1)!.ops[0];
    expect(op).toMatchObject({ op: "create_item", date: "2027-04-12", fields: { title: "Coffee break", startTime: "14:20", endTime: "14:35", category: "restaurant" } });
  });

  it("lets a viewer ask questions but not propose changes", async () => {
    const r = await ask("Remove free time", VIEWER);
    expect(r.proposals).toHaveLength(0);
    expect(r.messages.at(-1)?.content).toMatch(/view this trip but not edit/);
    const summary = await ask("Summarize the day", VIEWER);
    expect(summary.messages.at(-1)?.content).toMatch(/Cruise arrival/);
  });

  it("keeps conversations, and the AI tool rejects malformed operations", async () => {
    const first = await ask("check for problems");
    const second = await sendAssistantMessage(db, OWNER, TRIP, { text: "Summarize the day", conversationId: first.conversationId, contextDate: "2027-04-12" });
    expect(second.conversationId).toBe(first.conversationId);
    expect(second.messages.length).toBe(4);
    const ctx: ToolRunContext = { db, userId: OWNER, tripId: TRIP, conversationId: first.conversationId, proposalIds: [], loadState: () => state(db) };
    const bad = JSON.parse(await runTool(ctx, "propose_changes", { summary: "x", ops: [{ op: "drop_table" }] }));
    expect(bad.error).toMatch(/Invalid change/);
    const lockAttempt = JSON.parse(await runTool(ctx, "propose_changes", { summary: "x", ops: [{ op: "set_lock", itemId: byTitle(await state(db), "Cruise departure").id, locked: false }] }));
    expect(lockAttempt.blockingProblems.join(" ")).toMatch(/lock/i);
  });

  it("does not invent places when no maps service is configured", async () => {
    const ctx: ToolRunContext = { db, userId: OWNER, tripId: TRIP, conversationId: "", proposalIds: [], loadState: () => state(db) };
    const res = JSON.parse(await runTool(ctx, "search_places", { query: "sushi near Omaezaki" }));
    expect(res).toMatchObject({ configured: false, results: [] });
    const s = await state(db);
    const route = JSON.parse(await runTool(ctx, "estimate_route", { fromItemId: byTitle(s, "Cruise arrival").id, toItemId: byTitle(s, "Hamaoka").id }));
    expect(route.durationMinutes).toBeNull();
    expect(route.quality).toBe("straight_line_estimate");
  });
});
