import type { Database, Sql } from "@/lib/db";
import { simulateChange, type Simulation } from "@/lib/domain/changes";
import { changeOpSchema, type ChangeOp, type ChangeSource, type Issue, type TripState } from "@/lib/domain/types";
import { publish } from "@/lib/realtime/bus";
import { ensureDayRow, loadTripState, updateItemRow, writeLocation } from "./repo";
import { z } from "zod";

export class ChangeError extends Error {
  /** Titles of activities someone else changed meanwhile (an offline edit that no longer fits). */
  conflict?: string[];
  constructor(message: string, readonly status = 400, readonly simulation?: Simulation) {
    super(message);
  }
}

export interface ChangeSetRecord {
  id: string;
  tripId: string;
  source: ChangeSource;
  status: "proposed" | "applied" | "rejected" | "undone" | "failed" | "superseded";
  summary: string;
  ops: ChangeOp[];
  validation: ValidationSummary;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  decidedAt: string | null;
  undoesChangeSetId: string | null;
}

export interface ValidationSummary {
  canApply: boolean;
  opErrors: Issue[];
  introduced: Issue[];
  resolved: Issue[];
  previews: Simulation["previews"];
}

function summarize(sim: Simulation): ValidationSummary {
  return { canApply: sim.canApply, opErrors: sim.opErrors, introduced: sim.introduced, resolved: sim.resolved, previews: sim.previews };
}

function mapChangeSet(r: Record<string, unknown>): ChangeSetRecord {
  return {
    id: String(r.id), tripId: String(r.trip_id), source: r.source as ChangeSource, status: r.status as ChangeSetRecord["status"],
    summary: String(r.summary), ops: r.ops as ChangeOp[], validation: r.validation as ValidationSummary,
    createdBy: (r.created_by as string) ?? null, createdByName: (r.created_by_name as string) ?? null,
    createdAt: String(r.created_at), decidedAt: (r.decided_at as string) ?? null,
    undoesChangeSetId: (r.undoes_change_set_id as string) ?? null,
  };
}

const opsSchema = z.array(changeOpSchema).min(1).max(50);

export function parseOps(raw: unknown): ChangeOp[] {
  const parsed = opsSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ChangeError(`Invalid change: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  return parsed.data;
}

async function requireEditor(sql: Sql, tripId: string): Promise<TripState> {
  const state = await loadTripState(sql, tripId);
  if (!state) throw new ChangeError("Trip not found", 404);
  if (state.trip.role !== "owner" && state.trip.role !== "editor") throw new ChangeError("You can view this trip but not edit it", 403);
  return state;
}

/** Writes simulated operations to the database. Must run in the same transaction as the checks. */
async function executeOps(sql: Sql, state: TripState, ops: ChangeOp[], actorId: string, source: ChangeSource, changeSetId: string) {
  const tripId = state.trip.id;
  const audit = (action: string, entityId: string, before: unknown, after: unknown) =>
    sql.query(
      `insert into public.audit_logs (trip_id, actor_id, source, action, entity_type, entity_id, before, after, change_set_id)
       values ($1, $2, $3, $4, 'itinerary_item', $5, $6, $7, $8)`,
      [tripId, actorId, source, action, entityId, before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after), changeSetId],
    );
  const snapshot = async (id: string) =>
    (await sql.query(`select * , start_time::text as start_time, end_time::text as end_time from public.itinerary_items where id = $1`, [id]))[0] ?? null;

  for (const op of ops) {
    switch (op.op) {
      case "create_item": {
        const dayId = await ensureDayRow(sql, tripId, op.date, state.trip.defaultTimezone);
        const pos = await sql.query<{ n: number }>(`select count(*)::int as n from public.itinerary_items where day_id = $1`, [dayId]);
        await sql.query(
          `insert into public.itinerary_items (id, trip_id, day_id, title, position, created_by, data_source, is_locked, lock_reason, anchor)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [op.id, tripId, dayId, op.fields.title, pos[0].n, actorId, source === "ai" ? "ai_suggestion" : null,
            false, op.restoreLock?.reason ?? null, op.restoreLock?.anchor ?? null],
        );
        const { location, ...rest } = op.fields;
        await updateItemRow(sql, tripId, op.id!, rest);
        if (location) {
          const locId = await writeLocation(sql, tripId, null, location);
          await sql.query(`update public.itinerary_items set location_id = $2 where id = $1`, [op.id, locId]);
        }
        if (op.restoreLock?.locked) {
          await sql.query(`update public.itinerary_items set is_locked = true where id = $1`, [op.id]);
        }
        await audit("create", op.id!, null, await snapshot(op.id!));
        break;
      }
      case "update_item": {
        const before = await snapshot(op.itemId);
        await updateItemRow(sql, tripId, op.itemId, op.fields);
        await audit("update", op.itemId, before, await snapshot(op.itemId));
        break;
      }
      case "move_item": {
        const before = await snapshot(op.itemId);
        const dayId = await ensureDayRow(sql, tripId, op.toDate, state.trip.defaultTimezone);
        const fields: Record<string, unknown> = {};
        if (op.startTime !== undefined) fields.startTime = op.startTime;
        if (op.endTime !== undefined) fields.endTime = op.endTime;
        await sql.query(`update public.itinerary_items set day_id = $2 where id = $1`, [op.itemId, dayId]);
        await updateItemRow(sql, tripId, op.itemId, fields);
        await audit("move", op.itemId, before, await snapshot(op.itemId));
        break;
      }
      case "delete_item": {
        const before = await snapshot(op.itemId);
        const rows = await sql.query(`delete from public.itinerary_items where id = $1 returning id`, [op.itemId]);
        if (rows.length === 0) throw new ChangeError("Activity not found or not editable", 404);
        await audit("delete", op.itemId, before, null);
        break;
      }
      case "set_lock": {
        const before = await snapshot(op.itemId);
        await sql.query(
          `update public.itinerary_items set is_locked = $2, lock_reason = coalesce($3, lock_reason) where id = $1`,
          [op.itemId, op.locked, op.reason ?? null],
        );
        await audit(op.locked ? "lock" : "unlock", op.itemId, before, await snapshot(op.itemId));
        break;
      }
    }
  }
}

async function insertChangeSet(
  sql: Sql, tripId: string, userId: string, source: ChangeSource, status: string, summary: string, sim: Simulation,
  extra: { conversationId?: string | null; undoes?: string | null; clientChangeId?: string | null } = {},
): Promise<string> {
  const rows = await sql.query<{ id: string }>(
    `insert into public.change_sets (trip_id, source, status, summary, ops, inverse_ops, expected_versions, validation, conversation_id,
       undoes_change_set_id, created_by, decided_by, decided_at, client_change_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) returning id`,
    [tripId, source, status, summary, JSON.stringify(sim.ops), JSON.stringify(sim.inverseOps), JSON.stringify(sim.expectedVersions),
      JSON.stringify(summarize(sim)), extra.conversationId ?? null, extra.undoes ?? null, userId,
      status === "applied" ? userId : null, status === "applied" ? new Date().toISOString() : null, extra.clientChangeId ?? null],
  );
  return rows[0].id;
}

function checkVersions(state: TripState, expected: Record<string, number>): string[] {
  const stale: string[] = [];
  for (const [id, v] of Object.entries(expected)) {
    const cur = state.items.find((i) => i.id === id);
    if (!cur || cur.version !== v) stale.push(cur?.title ?? "a deleted activity");
  }
  return stale;
}

/** Checks a change without saving anything. */
export async function previewChange(db: Database, userId: string, tripId: string, ops: ChangeOp[], source: ChangeSource) {
  return db.asUser(userId, async (sql) => {
    const state = await requireEditor(sql, tripId);
    return summarize(simulateChange(state, ops, source));
  });
}

export interface ManualChangeOptions {
  /** Id the phone gave an edit it saved while offline. A repeat of the same id is not applied twice. */
  clientChangeId?: string;
  /**
   * Versions of the activities as the phone last saw them. If any of them changed since (someone
   * else edited it while this phone was offline), the edit is refused with a conflict.
   */
  expectedVersions?: Record<string, number>;
}

/**
 * A person's own edit: checked and applied at once. Blocking problems (a
 * locked event, a missed departure, the return-to-port deadline) refuse the
 * change; warnings are returned so the screen can show them.
 */
export async function applyManualChange(
  db: Database, userId: string, tripId: string, ops: ChangeOp[], summary: string, opts: ManualChangeOptions = {},
) {
  const result = await db.asUser(userId, async (sql) => {
    const state = await requireEditor(sql, tripId);
    if (opts.clientChangeId) {
      const prev = await sql.query<{ id: string; validation: ValidationSummary }>(
        `select id, validation from public.change_sets where trip_id = $1 and client_change_id = $2`, [tripId, opts.clientChangeId]);
      if (prev[0]) return { id: prev[0].id, validation: prev[0].validation, duplicate: true };
    }
    if (opts.expectedVersions) {
      const stale = checkVersions(state, opts.expectedVersions);
      if (stale.length) {
        const err = new ChangeError(`Someone changed ${stale.join(", ")} while you were offline, so this edit wasn't saved.`, 409);
        err.conflict = stale;
        throw err;
      }
    }
    const sim = simulateChange(state, ops, "manual");
    if (!sim.canApply) throw new ChangeError(blockingMessage(sim), 409, sim);
    const id = await insertChangeSet(sql, tripId, userId, "manual", "applied", summary, sim, { clientChangeId: opts.clientChangeId });
    await executeOps(sql, state, sim.ops, userId, "manual", id);
    return { id, validation: summarize(sim), duplicate: false };
  });
  if (!result.duplicate) await publish({ tripId, type: "trip.changed", changeSetId: result.id, actorId: userId });
  return result;
}

/** An assistant suggestion: stored as 'proposed' and never applied without a person's approval. */
export async function proposeChange(
  db: Database, userId: string, tripId: string, ops: ChangeOp[], summary: string, conversationId: string | null,
) {
  const result = await db.asUser(userId, async (sql) => {
    const state = await requireEditor(sql, tripId);
    const sim = simulateChange(state, ops, "ai");
    const id = await insertChangeSet(sql, tripId, userId, "ai", "proposed", summary, sim, { conversationId });
    return { id, validation: summarize(sim) };
  });
  await publish({ tripId, type: "change_set.proposed", changeSetId: result.id, actorId: userId });
  return result;
}

/** Applies an approved proposal after checking again against the itinerary as it is now. */
export async function approveChange(db: Database, userId: string, tripId: string, changeSetId: string) {
  const result = await db.asUser(userId, async (sql) => {
    const state = await requireEditor(sql, tripId);
    const rows = await sql.query(`select * from public.change_sets where id = $1 and trip_id = $2 for update`, [changeSetId, tripId]);
    const cs = rows[0];
    if (!cs) throw new ChangeError("Proposal not found", 404);
    if (cs.status !== "proposed") throw new ChangeError(`This proposal was already ${cs.status}`, 409);
    const stale = checkVersions(state, cs.expected_versions as Record<string, number>);
    if (stale.length) {
      await sql.query(`update public.change_sets set status = 'superseded', decided_by = $2, decided_at = now() where id = $1`, [changeSetId, userId]);
      throw new ChangeError(`The itinerary changed since this was proposed (${stale.join(", ")}). Ask again for a fresh proposal.`, 409);
    }
    const sim = simulateChange(state, cs.ops as ChangeOp[], cs.source as ChangeSource);
    if (!sim.canApply) throw new ChangeError(blockingMessage(sim), 409, sim);
    await executeOps(sql, state, sim.ops, userId, cs.source as ChangeSource, changeSetId);
    await sql.query(
      `update public.change_sets set status = 'applied', inverse_ops = $2, validation = $3, decided_by = $4, decided_at = now() where id = $1`,
      [changeSetId, JSON.stringify(sim.inverseOps), JSON.stringify(summarize(sim)), userId],
    );
    return { id: changeSetId, validation: summarize(sim) };
  });
  await publish({ tripId, type: "trip.changed", changeSetId, actorId: userId });
  return result;
}

export async function rejectChange(db: Database, userId: string, tripId: string, changeSetId: string) {
  await db.asUser(userId, async (sql) => {
    await requireEditor(sql, tripId);
    const rows = await sql.query(
      `update public.change_sets set status = 'rejected', decided_by = $3, decided_at = now()
       where id = $1 and trip_id = $2 and status = 'proposed' returning id`,
      [changeSetId, tripId, userId],
    );
    if (rows.length === 0) throw new ChangeError("Proposal not found or already decided", 409);
  });
  await publish({ tripId, type: "trip.changed", changeSetId, actorId: userId });
}

/**
 * Reverts an applied change set. Refused when any activity it touched has
 * changed since, so undo never silently overwrites someone else's later edit.
 */
export async function undoChange(db: Database, userId: string, tripId: string, changeSetId: string) {
  const result = await db.asUser(userId, async (sql) => {
    const state = await requireEditor(sql, tripId);
    const rows = await sql.query(`select * from public.change_sets where id = $1 and trip_id = $2 for update`, [changeSetId, tripId]);
    const cs = rows[0];
    if (!cs) throw new ChangeError("Change not found", 404);
    if (cs.status !== "applied") throw new ChangeError(`Only applied changes can be undone (this one is ${cs.status})`, 409);
    const inverse = cs.inverse_ops as ChangeOp[];
    if (!inverse?.length) throw new ChangeError("This change has nothing to undo", 409);

    // Every item the change touched must still be exactly as the change left it.
    const touched = new Set<string>();
    for (const op of cs.ops as ChangeOp[]) touched.add(op.op === "create_item" ? op.id! : op.itemId);
    const logs = await sql.query<{ entity_id: string; after: { version?: number } | null }>(
      `select entity_id, after from public.audit_logs where change_set_id = $1 order by id`, [changeSetId]);
    const lastVersion = new Map<string, number | null>();
    for (const l of logs) lastVersion.set(l.entity_id, l.after?.version ?? null);
    const stale: string[] = [];
    for (const id of touched) {
      const cur = state.items.find((i) => i.id === id);
      const expected = lastVersion.get(id);
      if (expected === null) { if (cur) stale.push(cur.title); continue; }
      if (!cur || cur.version !== expected) stale.push(cur?.title ?? "a deleted activity");
    }
    if (stale.length) throw new ChangeError(`Can't undo: ${stale.join(", ")} changed afterwards. Undo the later change first.`, 409);

    const sim = simulateChange(state, inverse, "undo");
    if (sim.opErrors.length) throw new ChangeError(blockingMessage(sim), 409, sim);
    const id = await insertChangeSet(sql, tripId, userId, "undo", "applied", `Undo: ${cs.summary}`, sim, { undoes: changeSetId });
    await executeOps(sql, state, sim.ops, userId, "undo", id);
    await sql.query(`update public.change_sets set status = 'undone' where id = $1`, [changeSetId]);
    return { id, validation: summarize(sim) };
  });
  await publish({ tripId, type: "trip.changed", changeSetId: result.id, actorId: userId });
  return result;
}

export async function listChangeSets(db: Database, userId: string, tripId: string, limit = 100): Promise<ChangeSetRecord[]> {
  return db.asUser(userId, async (sql) => {
    const rows = await sql.query(
      `select c.*, c.created_at::text as created_at, c.decided_at::text as decided_at, p.display_name as created_by_name
       from public.change_sets c left join public.profiles p on p.id = c.created_by
       where c.trip_id = $1 order by c.created_at desc limit $2`, [tripId, limit]);
    return rows.map(mapChangeSet);
  });
}

export async function getChangeSet(db: Database, userId: string, tripId: string, id: string): Promise<ChangeSetRecord | null> {
  return db.asUser(userId, async (sql) => {
    const rows = await sql.query(
      `select c.*, c.created_at::text as created_at, c.decided_at::text as decided_at, p.display_name as created_by_name
       from public.change_sets c left join public.profiles p on p.id = c.created_by where c.id = $1 and c.trip_id = $2`, [id, tripId]);
    return rows[0] ? mapChangeSet(rows[0]) : null;
  });
}

function blockingMessage(sim: Simulation): string {
  const errs = [...sim.opErrors, ...sim.introduced.filter((i) => i.severity === "error")];
  return errs.map((e) => e.message).join(" ") || "This change can't be applied.";
}
