import type { Sql } from "@/lib/db";
import type {
  Constraint, Day, Item, ItemFields, Location, Role, TransportSegment, Trip, TripState,
} from "@/lib/domain/types";

/* Row mappers. Dates and times are cast to text in SQL so both drivers agree. */

const TRIP_COLS = `t.id, t.name, t.description, t.start_date::text as start_date, t.end_date::text as end_date,
  t.default_currency, t.default_language, t.default_timezone, t.status, t.created_at::text as created_at,
  t.updated_at::text as updated_at, public.trip_role(t.id) as role`;

type Row = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export function mapTrip(r: Row): Trip {
  return {
    id: String(r.id), name: String(r.name), description: s(r.description), startDate: s(r.start_date),
    endDate: s(r.end_date), defaultCurrency: String(r.default_currency), defaultLanguage: String(r.default_language),
    defaultTimezone: String(r.default_timezone), status: r.status as Trip["status"], role: r.role as Role,
    createdAt: String(r.created_at), updatedAt: String(r.updated_at),
  };
}

function mapItem(r: Row): Item {
  return {
    id: String(r.id), dayId: String(r.day_id), date: String(r.date), title: String(r.title),
    category: r.category as Item["category"], startTime: s(r.start_time), endTime: s(r.end_time),
    position: Number(r.position), locationId: s(r.location_id), admissionFee: s(r.admission_fee),
    reservationInfo: s(r.reservation_info), notes: s(r.notes), transportMode: (r.transport_mode as Item["transportMode"]) ?? null,
    estTravelMinutes: n(r.est_travel_minutes), estimatedCost: n(r.estimated_cost), costCurrency: s(r.cost_currency),
    priority: r.priority as Item["priority"], status: r.status as Item["status"], isLocked: Boolean(r.is_locked),
    lockReason: s(r.lock_reason), anchor: (r.anchor as Item["anchor"]) ?? null, dataSource: s(r.data_source),
    version: Number(r.version), updatedAt: String(r.updated_at),
  };
}

function mapLocation(r: Row): Location {
  return {
    id: String(r.id), name: String(r.name), address: s(r.address), lat: n(r.lat), lng: n(r.lng),
    coordinatesSource: s(r.coordinates_source), website: s(r.website),
    openingHours: (r.opening_hours as Location["openingHours"]) ?? null, openingHoursSource: s(r.opening_hours_source),
    openingHoursVerifiedAt: s(r.opening_hours_verified_at),
  };
}

export async function getTrip(sql: Sql, tripId: string): Promise<Trip | null> {
  const rows = await sql.query(`select ${TRIP_COLS} from public.trips t where t.id = $1`, [tripId]);
  return rows[0] ? mapTrip(rows[0]) : null;
}

export async function listTrips(sql: Sql): Promise<(Trip & { itemCount: number; participantCount: number })[]> {
  const rows = await sql.query(
    `select ${TRIP_COLS},
       (select count(*) from public.itinerary_items i where i.trip_id = t.id)::int as item_count,
       (select count(*) from public.trip_participants p where p.trip_id = t.id)::int as participant_count
     from public.trips t order by t.start_date nulls last, t.created_at`,
  );
  return rows.map((r) => ({ ...mapTrip(r), itemCount: Number(r.item_count), participantCount: Number(r.participant_count) }));
}

export async function loadTripState(sql: Sql, tripId: string): Promise<TripState | null> {
  const trip = await getTrip(sql, tripId);
  if (!trip) return null;
  const [days, items, locations, segments, constraints] = await Promise.all([
    sql.query(`select id, date::text as date, timezone, title, notes from public.itinerary_days where trip_id = $1 order by date`, [tripId]),
    sql.query(
      `select i.*, d.date::text as date, to_char(i.start_time, 'HH24:MI') as start_time, to_char(i.end_time, 'HH24:MI') as end_time,
              i.updated_at::text as updated_at
       from public.itinerary_items i join public.itinerary_days d on d.id = i.day_id
       where i.trip_id = $1 order by d.date, i.start_time nulls last, i.position`, [tripId]),
    sql.query(`select *, opening_hours_verified_at::text as opening_hours_verified_at from public.locations where trip_id = $1`, [tripId]),
    sql.query(`select *, verified_at::text as verified_at from public.transport_segments where trip_id = $1`, [tripId]),
    sql.query(`select * from public.scheduling_constraints where trip_id = $1 order by created_at`, [tripId]),
  ]);
  return {
    trip,
    days: days.map((r): Day => ({ id: String(r.id), date: String(r.date), timezone: String(r.timezone), title: s(r.title), notes: s(r.notes) })),
    items: items.map(mapItem),
    locations: locations.map(mapLocation),
    segments: segments.map((r): TransportSegment => ({
      id: String(r.id), fromItemId: String(r.from_item_id), toItemId: String(r.to_item_id), mode: r.mode as TransportSegment["mode"],
      durationMinutes: n(r.duration_minutes), distanceMeters: n(r.distance_meters), source: String(r.source),
      isVerified: Boolean(r.is_verified), verifiedAt: s(r.verified_at),
    })),
    constraints: constraints.map((r): Constraint => ({
      id: String(r.id), dayId: s(r.day_id), kind: r.kind as Constraint["kind"], params: (r.params as Record<string, unknown>) ?? {},
      isHard: Boolean(r.is_hard), description: s(r.description),
    })),
  };
}

/* Writes. Each runs inside the caller's (row-level-security) transaction. */

export async function ensureDayRow(sql: Sql, tripId: string, date: string, timezone: string): Promise<string> {
  const rows = await sql.query<{ id: string }>(
    `insert into public.itinerary_days (trip_id, date, timezone) values ($1, $2, $3)
     on conflict (trip_id, date) do update set date = excluded.date returning id`,
    [tripId, date, timezone],
  );
  return rows[0].id;
}

const COLUMN: Record<string, string> = {
  title: "title", category: "category", startTime: "start_time", endTime: "end_time", admissionFee: "admission_fee",
  reservationInfo: "reservation_info", notes: "notes", transportMode: "transport_mode", estTravelMinutes: "est_travel_minutes",
  estimatedCost: "estimated_cost", costCurrency: "cost_currency", priority: "priority", status: "status",
};

export async function writeLocation(sql: Sql, tripId: string, existingId: string | null, loc: NonNullable<ItemFields["location"]>): Promise<string> {
  if (existingId) {
    await sql.query(
      `update public.locations set name = $2, address = coalesce($3, address),
         coordinates_source = case when $4::float8 is distinct from lat or $5::float8 is distinct from lng then 'user' else coordinates_source end,
         lat = coalesce($4, lat), lng = coalesce($5, lng), website = coalesce($6, website) where id = $1`,
      [existingId, loc.name, loc.address ?? null, loc.lat ?? null, loc.lng ?? null, loc.website ?? null],
    );
    return existingId;
  }
  const rows = await sql.query<{ id: string }>(
    `insert into public.locations (trip_id, name, address, lat, lng, coordinates_source, website)
     values ($1, $2, $3, $4, $5, $6, $7) returning id`,
    [tripId, loc.name, loc.address ?? null, loc.lat ?? null, loc.lng ?? null, loc.lat != null ? "user" : null, loc.website ?? null],
  );
  return rows[0].id;
}

export async function updateItemRow(sql: Sql, tripId: string, itemId: string, fields: ItemFields) {
  const sets: string[] = [];
  const params: unknown[] = [itemId];
  for (const [k, v] of Object.entries(fields)) {
    if (k === "location") continue;
    const col = COLUMN[k];
    if (!col) continue;
    params.push(v);
    sets.push(`${col} = $${params.length}`);
  }
  if (fields.location !== undefined) {
    if (fields.location === null) {
      sets.push(`location_id = null`);
    } else {
      const cur = await sql.query<{ location_id: string | null }>(`select location_id from public.itinerary_items where id = $1`, [itemId]);
      const locId = await writeLocation(sql, tripId, cur[0]?.location_id ?? null, fields.location);
      params.push(locId);
      sets.push(`location_id = $${params.length}`);
    }
  }
  if (sets.length === 0) return;
  const rows = await sql.query(`update public.itinerary_items set ${sets.join(", ")} where id = $1 returning id`, params);
  if (rows.length === 0) throw new Error("Activity not found or not editable");
}
