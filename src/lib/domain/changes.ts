import { validateItinerary, diffIssues } from "./validation";
import type { ChangeOp, ChangeSource, Day, Issue, Item, ItemFields, Location, TripState } from "./types";

const SCHEDULE_FIELDS = ["startTime", "endTime"] as const;

export interface OpPreview {
  index: number;
  op: ChangeOp["op"];
  itemId: string;
  title: string;
  date: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface Simulation {
  ops: ChangeOp[];
  /** Problems with the operations themselves (unknown item, locked event...). Always blocking. */
  opErrors: Issue[];
  before: Issue[];
  after: Issue[];
  introduced: Issue[];
  resolved: Issue[];
  /** True when the change may be applied: no op errors and no new error-level issues. */
  canApply: boolean;
  previews: OpPreview[];
  inverseOps: ChangeOp[];
  /** Versions of existing items this change was computed against. */
  expectedVersions: Record<string, number>;
  state: TripState;
}

function err(code: string, message: string, itemIds: string[], params: Record<string, string | number> = {}): Issue {
  return { code, severity: "error", message, params, itemIds, key: `op:${code}:${itemIds.join(",")}` };
}

function newId() {
  return globalThis.crypto.randomUUID();
}

function clone(state: TripState): TripState {
  return structuredClone(state);
}

/** Item fields as they would be written back by a create_item (used for undo of a delete). */
export function snapshotFields(item: Item, loc: Location | undefined): ItemFields & { title: string } {
  return {
    title: item.title,
    category: item.category,
    startTime: item.startTime,
    endTime: item.endTime,
    admissionFee: item.admissionFee,
    reservationInfo: item.reservationInfo,
    notes: item.notes,
    transportMode: item.transportMode,
    estTravelMinutes: item.estTravelMinutes,
    estimatedCost: item.estimatedCost,
    costCurrency: item.costCurrency,
    priority: item.priority,
    status: item.status,
    location: loc ? { name: loc.name, address: loc.address, lat: loc.lat, lng: loc.lng, website: loc.website } : null,
  };
}

function view(item: Item, keys?: string[]): Record<string, unknown> {
  const all: Record<string, unknown> = {
    date: item.date, startTime: item.startTime, endTime: item.endTime, title: item.title, category: item.category,
    notes: item.notes, isLocked: item.isLocked,
  };
  if (!keys) return all;
  const out: Record<string, unknown> = {};
  for (const k of keys) out[k] = k in all ? all[k] : (item as unknown as Record<string, unknown>)[k];
  return out;
}

function ensureDay(state: TripState, date: string): Day | null {
  let day = state.days.find((d) => d.date === date);
  if (day) return day;
  const { startDate, endDate } = state.trip;
  if ((startDate && date < startDate) || (endDate && date > endDate)) return null;
  day = { id: newId(), date, timezone: state.trip.defaultTimezone, title: null, notes: null };
  state.days.push(day);
  state.days.sort((a, b) => a.date.localeCompare(b.date));
  return day;
}

function applyFields(state: TripState, item: Item, fields: ItemFields) {
  for (const [k, v] of Object.entries(fields)) {
    if (k === "location") continue;
    (item as unknown as Record<string, unknown>)[k] = v;
  }
  if (fields.location !== undefined) {
    if (fields.location === null) {
      item.locationId = null;
    } else {
      const existing = item.locationId ? state.locations.find((l) => l.id === item.locationId) : undefined;
      if (existing) {
        Object.assign(existing, {
          name: fields.location.name,
          address: fields.location.address ?? existing.address,
          lat: fields.location.lat ?? existing.lat,
          lng: fields.location.lng ?? existing.lng,
          website: fields.location.website ?? existing.website,
        });
      } else {
        const loc: Location = {
          id: newId(), name: fields.location.name, address: fields.location.address ?? null,
          lat: fields.location.lat ?? null, lng: fields.location.lng ?? null, coordinatesSource: fields.location.lat != null ? "user" : null,
          website: fields.location.website ?? null, openingHours: null, openingHoursSource: null, openingHoursVerifiedAt: null,
        };
        state.locations.push(loc);
        item.locationId = loc.id;
      }
    }
  }
}

/** Gives every created item a fixed id so the stored change set is reproducible. */
export function normalizeOps(ops: ChangeOp[]): ChangeOp[] {
  return ops.map((op) => (op.op === "create_item" && !op.id ? { ...op, id: newId() } : op));
}

/**
 * Applies operations to a copy of the trip, checks every rule, and returns a
 * preview, the issues the change would introduce or resolve, and the inverse
 * operations needed to undo it. Pure apart from id generation.
 */
export function simulateChange(base: TripState, rawOps: ChangeOp[], source: ChangeSource): Simulation {
  const ops = normalizeOps(rawOps);
  const state = clone(base);
  const opErrors: Issue[] = [];
  const previews: OpPreview[] = [];
  const inverse: ChangeOp[] = [];
  const expectedVersions: Record<string, number> = {};
  const deleted = new Set<string>();
  const created = new Set<string>();

  const find = (id: string, index: number): Item | undefined => {
    const it = state.items.find((i) => i.id === id);
    if (!it || deleted.has(id)) {
      opErrors.push(err("unknown_item", `Change ${index + 1} refers to an activity that does not exist in this trip.`, [id]));
      return undefined;
    }
    if (!created.has(id) && expectedVersions[id] === undefined) {
      const orig = base.items.find((i) => i.id === id);
      if (orig) expectedVersions[id] = orig.version;
    }
    return it;
  };

  ops.forEach((op, index) => {
    switch (op.op) {
      case "create_item": {
        if (op.restoreLock?.locked && source !== "undo") {
          opErrors.push(err("cannot_create_locked", "New activities cannot be created already locked; lock them afterwards.", []));
          return;
        }
        if (state.items.some((i) => i.id === op.id)) {
          opErrors.push(err("duplicate_id", "An activity with this id already exists.", [op.id!]));
          return;
        }
        const day = ensureDay(state, op.date);
        if (!day) {
          opErrors.push(err("date_outside_trip", `${op.date} is outside the trip dates.`, [], { date: op.date }));
          return;
        }
        const item: Item = {
          id: op.id!, dayId: day.id, date: day.date, title: op.fields.title, category: "other",
          startTime: null, endTime: null, position: state.items.filter((i) => i.dayId === day.id).length,
          locationId: null, admissionFee: null, reservationInfo: null, notes: null, transportMode: null,
          estTravelMinutes: null, estimatedCost: null, costCurrency: null, priority: "normal", status: "planned",
          isLocked: op.restoreLock?.locked ?? false, lockReason: op.restoreLock?.reason ?? null,
          anchor: op.restoreLock?.anchor ?? null, dataSource: source === "ai" ? "ai_suggestion" : null,
          version: 1, updatedAt: new Date().toISOString(),
        };
        applyFields(state, item, op.fields);
        state.items.push(item);
        created.add(item.id);
        previews.push({ index, op: op.op, itemId: item.id, title: item.title, date: item.date, before: null, after: view(item) });
        inverse.unshift({ op: "delete_item", itemId: item.id });
        return;
      }
      case "update_item": {
        const it = find(op.itemId, index);
        if (!it) return;
        const keys = Object.keys(op.fields) as (keyof ItemFields)[];
        const touchesSchedule = SCHEDULE_FIELDS.some((f) => f in op.fields && op.fields[f] !== it[f]);
        if (it.isLocked && touchesSchedule) {
          opErrors.push(err("locked", `"${it.title}" is locked and cannot be rescheduled.`, [it.id], { title: it.title }));
          return;
        }
        if (it.isLocked && source === "ai") {
          opErrors.push(err("locked_ai", `"${it.title}" is locked; the assistant may not change locked events.`, [it.id], { title: it.title }));
          return;
        }
        const loc = it.locationId ? state.locations.find((l) => l.id === it.locationId) : undefined;
        const snap = snapshotFields(it, loc);
        const back: ItemFields = {};
        for (const k of keys) (back as Record<string, unknown>)[k] = (snap as Record<string, unknown>)[k];
        const before = view(it, keys.filter((k) => k !== "location"));
        applyFields(state, it, op.fields);
        previews.push({ index, op: op.op, itemId: it.id, title: it.title, date: it.date, before, after: view(it, keys.filter((k) => k !== "location")) });
        inverse.unshift({ op: "update_item", itemId: it.id, fields: back });
        return;
      }
      case "move_item": {
        const it = find(op.itemId, index);
        if (!it) return;
        if (it.isLocked) {
          opErrors.push(err(source === "ai" ? "locked_ai" : "locked", `"${it.title}" is locked and cannot be moved.`, [it.id], { title: it.title }));
          return;
        }
        const day = ensureDay(state, op.toDate);
        if (!day) {
          opErrors.push(err("date_outside_trip", `${op.toDate} is outside the trip dates.`, [it.id], { date: op.toDate }));
          return;
        }
        const before = view(it, ["date", "startTime", "endTime"]);
        inverse.unshift({ op: "move_item", itemId: it.id, toDate: it.date, startTime: it.startTime, endTime: it.endTime });
        it.dayId = day.id;
        it.date = day.date;
        if (op.startTime !== undefined) it.startTime = op.startTime;
        if (op.endTime !== undefined) it.endTime = op.endTime;
        previews.push({ index, op: op.op, itemId: it.id, title: it.title, date: it.date, before, after: view(it, ["date", "startTime", "endTime"]) });
        return;
      }
      case "delete_item": {
        const it = find(op.itemId, index);
        if (!it) return;
        if (it.isLocked) {
          opErrors.push(err(source === "ai" ? "locked_ai" : "locked", `"${it.title}" is locked and cannot be deleted.`, [it.id], { title: it.title }));
          return;
        }
        const loc = it.locationId ? state.locations.find((l) => l.id === it.locationId) : undefined;
        inverse.unshift({
          op: "create_item", id: it.id, date: it.date, fields: snapshotFields(it, loc),
          restoreLock: it.anchor ? { locked: false, reason: it.lockReason, anchor: it.anchor } : undefined,
        });
        deleted.add(it.id);
        state.items = state.items.filter((i) => i.id !== it.id);
        state.segments = state.segments.filter((s) => s.fromItemId !== it.id && s.toItemId !== it.id);
        previews.push({ index, op: op.op, itemId: it.id, title: it.title, date: it.date, before: view(it), after: null });
        return;
      }
      case "set_lock": {
        if (source === "ai") {
          opErrors.push(err("ai_cannot_lock", "Only a person can lock or unlock events.", [op.itemId]));
          return;
        }
        const it = find(op.itemId, index);
        if (!it) return;
        if (it.isLocked === op.locked) return;
        inverse.unshift({ op: "set_lock", itemId: it.id, locked: it.isLocked, reason: it.lockReason });
        const before = { isLocked: it.isLocked, lockReason: it.lockReason };
        it.isLocked = op.locked;
        if (op.reason !== undefined) it.lockReason = op.reason;
        previews.push({ index, op: op.op, itemId: it.id, title: it.title, date: it.date, before, after: { isLocked: it.isLocked, lockReason: it.lockReason } });
        return;
      }
    }
  });

  const before = validateItinerary(base);
  const after = validateItinerary(state);
  const { introduced, resolved } = diffIssues(before, after);
  const canApply = opErrors.length === 0 && !introduced.some((i) => i.severity === "error");
  return { ops, opErrors, before, after, introduced, resolved, canApply, previews, inverseOps: inverse, expectedVersions, state };
}
