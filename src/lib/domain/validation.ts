import { durationMinutes, fromMinutes, toMinutes, weekdayOf } from "./time";
import type { Constraint, Issue, Item, Location, Severity, TripState } from "./types";

/** Categories that are about getting somewhere rather than being somewhere. */
const MOVEMENT = new Set(["transportation", "walking", "car_rental", "flight", "train", "cruise"]);
/** Categories that don't need opening hours or a fixed place. */
const PLACELESS = new Set(["free_time", "transportation", "walking"]);

export const DEFAULT_MAX_ACTIVE_MINUTES = 12 * 60;

function issue(
  code: string,
  severity: Severity,
  message: string,
  itemIds: string[],
  date: string | undefined,
  params: Record<string, string | number> = {},
): Issue {
  return { code, severity, message, params, itemIds, date, key: `${code}:${date ?? ""}:${[...itemIds].sort().join(",")}` };
}

function byStart(a: Item, b: Item) {
  const sa = toMinutes(a.startTime) ?? 24 * 60;
  const sb = toMinutes(b.startTime) ?? 24 * 60;
  return sa - sb || a.position - b.position;
}

function constraintsForDay(state: TripState, dayId: string): Constraint[] {
  return state.constraints.filter((c) => c.dayId === null || c.dayId === dayId);
}

/**
 * Checks a whole itinerary and returns every problem found. Pure: no I/O, so
 * the same function checks the current plan, a manual edit and an AI proposal.
 */
export function validateItinerary(state: TripState): Issue[] {
  const issues: Issue[] = [];
  const locations = new Map(state.locations.map((l) => [l.id, l]));

  for (const day of state.days) {
    const items = state.items.filter((i) => i.dayId === day.id && i.status !== "cancelled").sort(byStart);
    const timed = items.filter((i) => i.startTime);

    // Times that make no sense on their own.
    for (const it of timed) {
      const d = durationMinutes(it.startTime, it.endTime);
      if (d !== null && d < 0) {
        issues.push(issue("end_before_start", "error", `"${it.title}" ends before it starts.`, [it.id], day.date, { title: it.title }));
      }
    }

    // Overlaps. Anything clashing with a locked event is an error.
    for (let i = 0; i < timed.length; i++) {
      for (let j = i + 1; j < timed.length; j++) {
        const a = timed[i];
        const b = timed[j];
        const aEnd = toMinutes(a.endTime) ?? toMinutes(a.startTime)!;
        const bStart = toMinutes(b.startTime)!;
        if (bStart >= aEnd) continue;
        if (a.endTime === null && b.startTime === a.startTime && a.isLocked === b.isLocked) continue;
        const withLocked = a.isLocked || b.isLocked;
        issues.push(
          issue(
            withLocked ? "overlaps_locked" : "overlap",
            withLocked ? "error" : "warning",
            withLocked
              ? `"${a.isLocked ? b.title : a.title}" overlaps the locked event "${a.isLocked ? a.title : b.title}".`
              : `"${a.title}" and "${b.title}" overlap.`,
            [a.id, b.id],
            day.date,
            { a: a.title, b: b.title },
          ),
        );
      }
    }

    // Arrivals and departures the day is built around.
    for (const anchor of timed.filter((i) => i.isLocked && i.anchor)) {
      const at = toMinutes(anchor.startTime)!;
      for (const it of timed) {
        if (it.id === anchor.id || it.isLocked) continue;
        const s = toMinutes(it.startTime)!;
        const e = toMinutes(it.endTime) ?? s;
        if (anchor.anchor === "departure" && e > at) {
          issues.push(issue("after_departure", "error",
            `"${it.title}" runs past the ${fromMinutes(at)} departure ("${anchor.title}") and could cause you to miss it.`,
            [it.id, anchor.id], day.date, { title: it.title, time: fromMinutes(at), anchor: anchor.title }));
        }
        if (anchor.anchor === "arrival" && s < at) {
          issues.push(issue("before_arrival", "error",
            `"${it.title}" starts before the ${fromMinutes(at)} arrival ("${anchor.title}").`,
            [it.id, anchor.id], day.date, { title: it.title, time: fromMinutes(at), anchor: anchor.title }));
        }
      }
    }

    // Opening hours, when known. Unverified sources are named in the message.
    for (const it of timed) {
      const loc = it.locationId ? locations.get(it.locationId) : undefined;
      const ranges = loc?.openingHours?.weekly?.[weekdayOf(day.date)];
      if (!loc || !ranges || PLACELESS.has(it.category) || MOVEMENT.has(it.category)) continue;
      const s = toMinutes(it.startTime)!;
      const e = toMinutes(it.endTime) ?? s;
      const fits = ranges.some(([o, c]) => s >= toMinutes(o)! && e <= toMinutes(c)!);
      if (!fits) {
        const hours = ranges.map(([o, c]) => `${o}–${c}`).join(", ") || "closed";
        issues.push(issue("outside_opening_hours", "warning",
          `"${it.title}" is scheduled outside its opening hours (${hours}; source: ${sourceLabel(loc)}).`,
          [it.id], day.date, { title: it.title, hours, source: sourceLabel(loc) }));
      }
    }

    // Travel between consecutive places.
    for (let i = 0; i + 1 < timed.length; i++) {
      const a = timed[i];
      // Next item that is somewhere (skip free time).
      const rest = timed.slice(i + 1);
      const b = rest.find((x) => x.category !== "free_time");
      if (!b) continue;
      const between = timed.slice(i + 1, timed.indexOf(b));
      const aLoc = a.locationId ? locations.get(a.locationId) : undefined;
      const bLoc = b.locationId ? locations.get(b.locationId) : undefined;
      if (!aLoc || !bLoc || aLoc.id === bLoc.id) continue;
      if (MOVEMENT.has(a.category) || MOVEMENT.has(b.category)) continue;
      if (between.some((x) => MOVEMENT.has(x.category))) continue;
      const seg = state.segments.find((s) => s.fromItemId === a.id && s.toItemId === b.id);
      const gap = toMinutes(b.startTime)! - (toMinutes(a.endTime) ?? toMinutes(a.startTime)!);
      if (seg?.durationMinutes != null) {
        if (gap < seg.durationMinutes) {
          issues.push(issue("insufficient_travel_time", "warning",
            `Only ${gap} min between "${a.title}" and "${b.title}", but the trip takes about ${seg.durationMinutes} min (${seg.isVerified ? "verified" : "unverified"}, source: ${seg.source}).`,
            [a.id, b.id], day.date, { a: a.title, b: b.title, gap, needed: seg.durationMinutes }));
        }
      } else if (b.transportMode && b.estTravelMinutes != null) {
        // The item's own "how we get here" estimate, entered by a person.
        if (gap < b.estTravelMinutes) {
          issues.push(issue("insufficient_travel_time", "warning",
            `Only ${gap} min between "${a.title}" and "${b.title}", but getting there is estimated at ${b.estTravelMinutes} min (user estimate, unverified).`,
            [a.id, b.id], day.date, { a: a.title, b: b.title, gap, needed: b.estTravelMinutes }));
        }
      } else if (!b.transportMode) {
        issues.push(issue("missing_transport", "warning",
          `No transport is planned between "${aLoc.name}" and "${bLoc.name}" (${gap} min gap).`,
          [a.id, b.id], day.date, { a: aLoc.name, b: bLoc.name, gap }));
      }
    }

    const cons = constraintsForDay(state, day.id);

    // Busy day.
    const active = timed
      .filter((i) => i.category !== "free_time" && !i.isLocked)
      .reduce((sum, i) => sum + Math.max(0, durationMinutes(i.startTime, i.endTime) ?? 0), 0);
    const maxActive = Number(cons.find((c) => c.kind === "max_active_hours")?.params.hours ?? DEFAULT_MAX_ACTIVE_MINUTES / 60) * 60;
    if (active > maxActive) {
      issues.push(issue("busy_day", "info",
        `This day has ${Math.round(active / 6) / 10} hours of planned activity (limit ${maxActive / 60} h).`,
        [], day.date, { hours: Math.round(active / 6) / 10, limit: maxActive / 60 }));
    }

    for (const c of cons) {
      if (c.kind === "return_by") {
        const deadline = String(c.params.time ?? "");
        const dl = toMinutes(deadline);
        if (dl === null) continue;
        for (const it of timed) {
          if (it.isLocked) continue;
          const e = toMinutes(it.endTime) ?? toMinutes(it.startTime)!;
          if (e > dl) {
            issues.push(issue("return_deadline", c.isHard ? "error" : "warning",
              `"${it.title}" ends at ${fromMinutes(e)}, after the ${deadline} deadline (${c.description ?? "return deadline"}).`,
              [it.id], day.date, { title: it.title, end: fromMinutes(e), deadline, reason: c.description ?? "" }));
          }
        }
      }
      if (c.kind === "min_buffer_minutes") {
        const need = Number(c.params.minutes ?? 0);
        for (let i = 0; i + 1 < timed.length; i++) {
          const a = timed[i];
          const b = timed[i + 1];
          if (a.category === "free_time" || b.category === "free_time") continue;
          const gap = toMinutes(b.startTime)! - (toMinutes(a.endTime) ?? toMinutes(a.startTime)!);
          if (gap >= 0 && gap < need && (MOVEMENT.has(a.category) || MOVEMENT.has(b.category))) {
            issues.push(issue("buffer_too_short", c.isHard ? "error" : "warning",
              `Only ${gap} min buffer between "${a.title}" and "${b.title}" (minimum ${need}).`,
              [a.id, b.id], day.date, { a: a.title, b: b.title, gap, need }));
          }
        }
      }
      if (c.kind === "meal_window") {
        const from = toMinutes(String(c.params.from ?? ""));
        const to = toMinutes(String(c.params.to ?? ""));
        const meal = String(c.params.meal ?? "meal");
        if (from === null || to === null || timed.length === 0) continue;
        const has = timed.some((i) => i.category === "restaurant" && toMinutes(i.startTime)! >= from && toMinutes(i.startTime)! <= to);
        if (!has) {
          issues.push(issue("meal_window", c.isHard ? "error" : "info",
            `No ${meal} is planned between ${fromMinutes(from)} and ${fromMinutes(to)}.`,
            [], day.date, { meal, from: fromMinutes(from), to: fromMinutes(to) }));
        }
      }
      if (c.kind === "max_daily_budget") {
        const max = Number(c.params.amount ?? NaN);
        const currency = String(c.params.currency ?? state.trip.defaultCurrency);
        const total = items
          .filter((i) => i.estimatedCost != null && (i.costCurrency ?? state.trip.defaultCurrency) === currency)
          .reduce((s, i) => s + (i.estimatedCost ?? 0), 0);
        if (Number.isFinite(max) && total > max) {
          issues.push(issue("over_budget", c.isHard ? "error" : "warning",
            `Planned costs of ${total} ${currency} exceed the ${max} ${currency} daily budget.`,
            [], day.date, { total, max, currency }));
        }
      }
    }
  }
  return issues;
}

export function sourceLabel(loc: Location): string {
  if (!loc.openingHoursSource) return "unknown source";
  return loc.openingHoursVerifiedAt
    ? `${loc.openingHoursSource}, verified ${loc.openingHoursVerifiedAt.slice(0, 10)}`
    : `${loc.openingHoursSource}, not verified`;
}

/** Constraint kinds that are stored and shown but not yet checked automatically. */
export const UNCHECKED_CONSTRAINTS = new Set(["max_daily_walking_km", "preferred_transport", "accessibility"]);

export function diffIssues(before: Issue[], after: Issue[]) {
  const beforeKeys = new Set(before.map((i) => i.key));
  const afterKeys = new Set(after.map((i) => i.key));
  return {
    introduced: after.filter((i) => !beforeKeys.has(i.key)),
    resolved: before.filter((i) => !afterKeys.has(i.key)),
    remaining: after.filter((i) => beforeKeys.has(i.key)),
  };
}
