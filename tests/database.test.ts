import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGliteDatabase } from "@/lib/db/pglite";
import {
  applyManualChange, approveChange, listChangeSets, proposeChange, rejectChange, undoChange,
} from "@/lib/services/changeSets";
import { acceptInvite, createInvite, createTrip, deleteTrip, duplicateTrip, listTrips } from "@/lib/services/trips";
import { bus } from "@/lib/realtime/bus";
import { byTitle, EDITOR, freshDb, OUTSIDER, OWNER, state, TRIP, VIEWER } from "./helpers";

let db: PGliteDatabase;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db.close(); });

describe("row-level security", () => {
  it("participants see the trip, outsiders do not", async () => {
    for (const u of [OWNER, EDITOR, VIEWER]) {
      expect((await db.asUser(u, (sql) => listTrips(sql))).map((t) => t.id)).toContain(TRIP);
    }
    expect(await db.asUser(OUTSIDER, (sql) => listTrips(sql))).toEqual([]);
    expect(await db.asUser(OUTSIDER, (sql) => sql.query(`select * from public.itinerary_items where trip_id = $1`, [TRIP]))).toEqual([]);
  });

  it("viewers cannot change anything, even with raw SQL", async () => {
    const rows = await db.asUser(VIEWER, (sql) =>
      sql.query(`update public.itinerary_items set title = 'hacked' where trip_id = $1 returning id`, [TRIP]));
    expect(rows).toEqual([]);
    await expect(db.asUser(VIEWER, (sql) =>
      sql.query(`insert into public.itinerary_items (trip_id, day_id, title) select trip_id, id, 'x' from public.itinerary_days where trip_id = $1`, [TRIP]),
    )).rejects.toThrow(/row-level security/);
    const s = await state(db, VIEWER);
    const lunch = byTitle(s, "Lunch");
    await expect(applyManualChange(db, VIEWER, TRIP, [{ op: "update_item", itemId: lunch.id, fields: { notes: "x" } }], "x"))
      .rejects.toThrow(/not edit/);
  });

  it("outsiders cannot add themselves to a trip", async () => {
    await expect(db.asUser(OUTSIDER, (sql) =>
      sql.query(`insert into public.trip_participants (trip_id, user_id, role) values ($1, $2, 'owner')`, [TRIP, OUTSIDER]),
    )).rejects.toThrow(/row-level security/);
  });

  it("editors cannot delete the trip or manage people; owners can", async () => {
    await expect(deleteTrip(db, EDITOR, TRIP)).rejects.toThrow(/owner/);
    await expect(db.asUser(EDITOR, (sql) =>
      sql.query(`update public.trip_participants set role = 'owner' where trip_id = $1 and user_id = $2 returning 1`, [TRIP, EDITOR]),
    )).resolves.toEqual([]);
  });

  it("assistant conversations are private to their author", async () => {
    await db.asUser(OWNER, (sql) => sql.query(`insert into public.ai_conversations (trip_id, user_id, title) values ($1, $2, 'mine')`, [TRIP, OWNER]));
    expect(await db.asUser(EDITOR, (sql) => sql.query(`select * from public.ai_conversations`))).toEqual([]);
  });
});

describe("database guard on locked events", () => {
  it("refuses to reschedule or delete a locked row even with direct SQL", async () => {
    const dep = byTitle(await state(db), "Cruise departure");
    await expect(db.asUser(OWNER, (sql) => sql.query(`update public.itinerary_items set start_time = '17:00' where id = $1`, [dep.id])))
      .rejects.toThrow(/locked event/);
    await expect(db.asUser(OWNER, (sql) => sql.query(`delete from public.itinerary_items where id = $1`, [dep.id])))
      .rejects.toThrow(/locked event/);
  });
});

describe("change sets: manual edits, AI proposals, history and undo", () => {
  it("applies a manual edit, records it, and undoes it", async () => {
    const events: string[] = [];
    const on = (e: { type: string }) => events.push(e.type);
    bus.on("trip", on);
    const lunch = byTitle(await state(db), "Lunch");
    const { id } = await applyManualChange(db, EDITOR, TRIP, [{ op: "update_item", itemId: lunch.id, fields: { notes: "Try the shirasu" } }], "Note on lunch");
    expect(byTitle(await state(db), "Lunch").notes).toBe("Try the shirasu");
    expect(events).toContain("trip.changed");
    const audit = await db.asUser(OWNER, (sql) => sql.query(`select source, action from public.audit_logs where change_set_id = $1`, [id]));
    expect(audit).toEqual([{ source: "manual", action: "update" }]);
    await undoChange(db, OWNER, TRIP, id);
    expect(byTitle(await state(db), "Lunch").notes).toBeNull();
    bus.off("trip", on);
  });

  it("refuses a manual change that breaks the return-to-port deadline", async () => {
    const marine = byTitle(await state(db), "Marine Park");
    await expect(applyManualChange(db, OWNER, TRIP, [{ op: "update_item", itemId: marine.id, fields: { endTime: "15:20" } }], "x"))
      .rejects.toThrow(/15:00/);
  });

  it("keeps AI proposals pending until a person approves them", async () => {
    const lunch = byTitle(await state(db), "Lunch");
    const p = await proposeChange(db, OWNER, TRIP, [{ op: "update_item", itemId: lunch.id, fields: { startTime: "12:30", endTime: "14:00" } }], "Move lunch 30 minutes later", null);
    expect(byTitle(await state(db), "Lunch").startTime).toBe("12:00");
    expect(p.validation.introduced.map((i) => i.code)).toContain("overlap");
    await approveChange(db, EDITOR, TRIP, p.id);
    expect(byTitle(await state(db), "Lunch").startTime).toBe("12:30");
    const history = await listChangeSets(db, OWNER, TRIP);
    expect(history.find((c) => c.id === p.id)?.source).toBe("ai");
    await undoChange(db, OWNER, TRIP, p.id);
    expect(byTitle(await state(db), "Lunch").startTime).toBe("12:00");
  });

  it("stores a proposal that touches a locked event but will never apply it", async () => {
    const dep = byTitle(await state(db), "Cruise departure");
    const p = await proposeChange(db, OWNER, TRIP, [{ op: "update_item", itemId: dep.id, fields: { startTime: "17:00" } }], "bad", null);
    expect(p.validation.canApply).toBe(false);
    await expect(approveChange(db, OWNER, TRIP, p.id)).rejects.toThrow(/locked/);
    expect(byTitle(await state(db), "Cruise departure").startTime).toBe("16:00");
  });

  it("refuses to apply a stale proposal after someone else edited the same activity", async () => {
    const lunch = byTitle(await state(db), "Lunch");
    const p = await proposeChange(db, OWNER, TRIP, [{ op: "update_item", itemId: lunch.id, fields: { endTime: "13:15" } }], "shorter lunch", null);
    await applyManualChange(db, EDITOR, TRIP, [{ op: "update_item", itemId: lunch.id, fields: { notes: "booked" } }], "note");
    await expect(approveChange(db, OWNER, TRIP, p.id)).rejects.toThrow(/changed since/);
  });

  it("refuses an undo that would overwrite a later edit", async () => {
    const free = byTitle(await state(db), "Free time");
    const first = await applyManualChange(db, OWNER, TRIP, [{ op: "update_item", itemId: free.id, fields: { notes: "beach" } }], "a");
    await applyManualChange(db, EDITOR, TRIP, [{ op: "update_item", itemId: free.id, fields: { notes: "souvenirs" } }], "b");
    await expect(undoChange(db, OWNER, TRIP, first.id)).rejects.toThrow(/changed afterwards/);
  });

  it("can reject a proposal and undo a delete", async () => {
    const free = byTitle(await state(db), "Free time");
    const p = await proposeChange(db, OWNER, TRIP, [{ op: "delete_item", itemId: free.id }], "drop free time", null);
    await rejectChange(db, OWNER, TRIP, p.id);
    await expect(approveChange(db, OWNER, TRIP, p.id)).rejects.toThrow(/already rejected/);
    const del = await applyManualChange(db, OWNER, TRIP, [{ op: "delete_item", itemId: free.id }], "delete");
    expect((await state(db)).items.some((i) => i.id === free.id)).toBe(false);
    await undoChange(db, OWNER, TRIP, del.id);
    expect(byTitle(await state(db), "Free time").id).toBe(free.id);
  });

  it("lets a person unlock, reschedule and re-lock in one audited change", async () => {
    const arr = byTitle(await state(db), "Cruise arrival");
    await applyManualChange(db, OWNER, TRIP, [
      { op: "set_lock", itemId: arr.id, locked: false },
      { op: "update_item", itemId: arr.id, fields: { startTime: "06:45" } },
      { op: "set_lock", itemId: arr.id, locked: true },
    ], "Cruise line moved arrival");
    const after = byTitle(await state(db), "Cruise arrival");
    expect([after.startTime, after.isLocked]).toEqual(["06:45", true]);
    const actions = await db.asUser(OWNER, (sql) => sql.query<{ action: string }>(
      `select action from public.audit_logs where entity_id = $1 order by id`, [arr.id]));
    expect(actions.map((a) => a.action)).toEqual(["unlock", "update", "lock"]);
  });
});

describe("trips and sharing", () => {
  it("creates a trip with days and makes the creator its owner", async () => {
    const id = await createTrip(db, VIEWER, { name: "Weekend in Haifa", startDate: "2027-01-01", endDate: "2027-01-03" });
    const trips = await db.asUser(VIEWER, (sql) => listTrips(sql));
    expect(trips.find((t) => t.id === id)?.role).toBe("owner");
    const days = await db.asUser(VIEWER, (sql) => sql.query(`select * from public.itinerary_days where trip_id = $1`, [id]));
    expect(days).toHaveLength(3);
  });

  it("joins through an invite link with the invite's role, and the token is single-purpose", async () => {
    const token = await createInvite(db, OWNER, TRIP, "viewer");
    await expect(createInvite(db, EDITOR, TRIP, "editor")).rejects.toThrow(/owner/);
    expect(await acceptInvite(db, OUTSIDER, token)).toBe(TRIP);
    const t = (await db.asUser(OUTSIDER, (sql) => listTrips(sql))).find((x) => x.id === TRIP);
    expect(t?.role).toBe("viewer");
    await expect(acceptInvite(db, OUTSIDER, "not-a-real-token")).rejects.toThrow(/isn't valid/);
    const stored = await db.asService((sql) => sql.query<{ token_hash: string }>(`select token_hash from public.trip_invites`));
    expect(stored.every((r) => r.token_hash !== token)).toBe(true);
  });

  it("duplicates a trip including locked events", async () => {
    const copy = await duplicateTrip(db, EDITOR, TRIP, "Copy");
    const s = await db.asUser(EDITOR, async (sql) => (await import("@/lib/services/repo")).loadTripState(sql, copy));
    expect(s?.trip.role).toBe("owner");
    expect(s?.items.filter((i) => i.isLocked)).toHaveLength(2);
    expect(s?.constraints.map((c) => c.kind).sort()).toEqual(["meal_window", "return_by"]);
    await deleteTrip(db, EDITOR, copy);
  });
});
