import { fromMinutes, toMinutes } from "./time";
import type { ChangeOp, Item } from "./types";

/**
 * Turns a drag-and-drop reorder within one day into schedule changes.
 *
 * Only the items between the old and new position move. They are packed one
 * after another from the start time of the first slot in that range, keeping
 * each activity's duration. Locked events never move: a flexible activity that
 * would run into one is placed after it. Untimed items keep no time.
 * Returns update operations for every item whose times changed.
 */
export function reorderOps(dayItems: Item[], fromIndex: number, toIndex: number): ChangeOp[] {
  if (fromIndex === toIndex) return [];
  const old = [...dayItems];
  const moved = [...old];
  const [it] = moved.splice(fromIndex, 1);
  if (it.isLocked) return [];
  moved.splice(toIndex, 0, it);

  const lo = Math.min(fromIndex, toIndex);
  const hi = Math.max(fromIndex, toIndex);
  const start = toMinutes(old[lo].startTime);
  if (start === null) return [];

  const locked = moved.slice(lo, hi + 1).filter((i) => i.isLocked);
  let cursor = start;
  const ops: ChangeOp[] = [];
  for (const item of moved.slice(lo, hi + 1)) {
    if (item.isLocked) {
      cursor = Math.max(cursor, toMinutes(item.endTime) ?? toMinutes(item.startTime) ?? cursor);
      continue;
    }
    const s = toMinutes(item.startTime);
    const e = toMinutes(item.endTime);
    if (s === null) continue;
    const dur = e === null ? 0 : Math.max(0, e - s);
    let ns = cursor;
    // Skip past any locked event this slot would collide with.
    for (const l of locked) {
      const ls = toMinutes(l.startTime)!;
      const le = toMinutes(l.endTime) ?? ls;
      if (ns < le && ns + dur > ls) ns = Math.max(ns, le);
    }
    const ne = ns + dur;
    cursor = ne;
    const startTime = fromMinutes(ns);
    const endTime = e === null ? null : fromMinutes(ne);
    if (startTime !== item.startTime || endTime !== item.endTime) {
      ops.push({ op: "update_item", itemId: item.id, fields: { startTime, endTime } });
    }
  }
  return ops;
}
