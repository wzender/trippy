import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { validateItinerary } from "@/lib/domain/validation";
import { simulateChange } from "@/lib/domain/changes";
import { reorderOps } from "@/lib/domain/reorder";
import type { TripState } from "@/lib/domain/types";
import { byTitle, freshDb, state } from "./helpers";
import type { PGliteDatabase } from "@/lib/db/pglite";

let db: PGliteDatabase;
let s: TripState;
beforeAll(async () => { db = await freshDb(); s = await state(db); });
afterAll(async () => { await db.close(); });

describe("validator on the Japan demo day", () => {
  it("finds no blocking problems in the plan as given", () => {
    const issues = validateItinerary(s);
    expect(issues.filter((i) => i.severity === "error")).toEqual([]);
  });

  it("flags the missing transport between lunch and Marine Park", () => {
    const codes = validateItinerary(s).map((i) => i.code);
    expect(codes).toContain("missing_transport");
  });

  it("treats running past the 15:00 return deadline as blocking", () => {
    const marine = byTitle(s, "Marine Park");
    const sim = simulateChange(s, [{ op: "update_item", itemId: marine.id, fields: { startTime: "14:30", endTime: "15:30" } }], "manual");
    expect(sim.canApply).toBe(false);
    expect(sim.introduced.map((i) => i.code)).toEqual(expect.arrayContaining(["return_deadline"]));
  });

  it("treats anything after the 16:00 departure as a missed departure", () => {
    const sim = simulateChange(s, [{ op: "create_item", date: "2027-04-12", fields: { title: "Late snack", category: "restaurant", startTime: "16:10", endTime: "16:40" } }], "manual");
    expect(sim.introduced.map((i) => i.code)).toContain("after_departure");
    expect(sim.canApply).toBe(false);
  });

  it("flags a visit outside opening hours and names the unverified source", () => {
    const museum = byTitle(s, "Hamaoka Nuclear");
    const wait = byTitle(s, "Flexible waiting");
    const drive = byTitle(s, "Drive to Hamaoka");
    const sim = simulateChange(s, [
      { op: "delete_item", itemId: wait.id },
      { op: "update_item", itemId: museum.id, fields: { startTime: "08:20", endTime: "09:50" } },
      { op: "update_item", itemId: drive.id, fields: { notes: "x" } },
    ], "manual");
    const issue = sim.introduced.find((i) => i.code === "outside_opening_hours");
    expect(issue?.message).toMatch(/not verified/);
    expect(sim.canApply).toBe(true); // a warning, not a block
  });

  it("reports overlaps as warnings and clashes with locked events as errors", () => {
    const lunch = byTitle(s, "Lunch");
    const sim = simulateChange(s, [{ op: "update_item", itemId: lunch.id, fields: { startTime: "12:30", endTime: "14:00" } }], "manual");
    expect(sim.introduced.find((i) => i.code === "overlap")?.severity).toBe("warning");
    const dis = byTitle(s, "Disembarkation");
    const sim2 = simulateChange(s, [{ op: "update_item", itemId: dis.id, fields: { startTime: "06:45", endTime: "07:15" } }], "manual");
    expect(sim2.introduced.map((i) => i.code)).toEqual(expect.arrayContaining(["before_arrival"]));
    expect(sim2.canApply).toBe(false);
  });
});

describe("locked events", () => {
  it("cannot be rescheduled, moved or deleted, by anyone", () => {
    const dep = byTitle(s, "Cruise departure");
    for (const op of [
      { op: "update_item" as const, itemId: dep.id, fields: { startTime: "17:00" } },
      { op: "move_item" as const, itemId: dep.id, toDate: "2027-04-12", startTime: "17:00" },
      { op: "delete_item" as const, itemId: dep.id },
    ]) {
      for (const source of ["manual", "ai"] as const) {
        const sim = simulateChange(s, [op], source);
        expect(sim.canApply).toBe(false);
        expect(sim.opErrors[0].code).toMatch(/^locked/);
      }
    }
  });

  it("the assistant may not touch a locked event at all, or unlock one", () => {
    const arr = byTitle(s, "Cruise arrival");
    expect(simulateChange(s, [{ op: "update_item", itemId: arr.id, fields: { notes: "hi" } }], "ai").opErrors[0].code).toBe("locked_ai");
    expect(simulateChange(s, [{ op: "set_lock", itemId: arr.id, locked: false }], "ai").opErrors[0].code).toBe("ai_cannot_lock");
  });

  it("a person can edit notes on a locked event, and unlock it explicitly", () => {
    const arr = byTitle(s, "Cruise arrival");
    expect(simulateChange(s, [{ op: "update_item", itemId: arr.id, fields: { notes: "Deck 5" } }], "manual").canApply).toBe(true);
    const sim = simulateChange(s, [{ op: "set_lock", itemId: arr.id, locked: false }, { op: "update_item", itemId: arr.id, fields: { startTime: "07:15" } }], "manual");
    expect(sim.opErrors).toEqual([]);
  });
});

describe("drag-and-drop reorder", () => {
  it("swaps two activities and keeps their durations", () => {
    const day = s.items.filter((i) => i.date === "2027-04-12");
    const from = day.findIndex((i) => i.title.startsWith("Marine Park"));
    const to = day.findIndex((i) => i.title.startsWith("Lunch"));
    const ops = reorderOps(day, from, to);
    const sim = simulateChange(s, ops, "manual");
    const marine = sim.state.items.find((i) => i.title.startsWith("Marine Park"))!;
    const lunch = sim.state.items.find((i) => i.title.startsWith("Lunch"))!;
    expect([marine.startTime, marine.endTime]).toEqual(["12:00", "12:45"]);
    expect([lunch.startTime, lunch.endTime]).toEqual(["12:45", "14:15"]);
  });

  it("never moves a locked event", () => {
    const day = s.items.filter((i) => i.date === "2027-04-12");
    const dep = day.findIndex((i) => i.title === "Cruise departure");
    expect(reorderOps(day, dep, 3)).toEqual([]);
  });
});

describe("inverse operations", () => {
  it("undo of a change restores the original itinerary", () => {
    const lunch = byTitle(s, "Lunch");
    const free = byTitle(s, "Free time");
    const ops = [
      { op: "update_item" as const, itemId: lunch.id, fields: { startTime: "12:15", endTime: "13:30", notes: "Sushi" } },
      { op: "delete_item" as const, itemId: free.id },
      { op: "create_item" as const, date: "2027-04-12", fields: { title: "Coffee", category: "restaurant" as const, startTime: "14:15", endTime: "14:40" } },
    ];
    const sim = simulateChange(s, ops, "manual");
    const back = simulateChange(sim.state, sim.inverseOps, "undo");
    const strip = (st: TripState) => st.items.map((i) => [i.id, i.title, i.startTime, i.endTime, i.notes, i.date]).sort();
    expect(strip(back.state)).toEqual(strip(s));
  });
});
