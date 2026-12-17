import { createHash, randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Database } from "@/lib/db";
import { dateSchema } from "@/lib/domain/types";
import { publish } from "@/lib/realtime/bus";
import { ChangeError } from "./changeSets";
import { getTrip, listTrips } from "./repo";

export const tripInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).nullish(),
  startDate: dateSchema.nullish(),
  endDate: dateSchema.nullish(),
  destination: z.string().max(200).nullish(),
  defaultCurrency: z.string().length(3).toUpperCase().optional(),
  defaultLanguage: z.enum(["en", "he", "ja"]).optional(),
  defaultTimezone: z.string().max(64).optional(),
}).refine((t) => !t.startDate || !t.endDate || t.endDate >= t.startDate, { message: "End date is before start date" });
export type TripInput = z.infer<typeof tripInputSchema>;

export { listTrips, getTrip };

export async function createTrip(db: Database, userId: string, input: TripInput) {
  return db.asUser(userId, async (sql) => {
    // The id is chosen here, not returned by the insert: RETURNING would need the
    // select policy to pass before the owner row (added by a trigger) exists.
    const id = randomUUID();
    await sql.query(
      `insert into public.trips (id, name, description, start_date, end_date, default_currency, default_language, default_timezone, created_by)
       values ($9, $1, $2, $3, $4, coalesce($5, 'USD'), coalesce($6, 'en'), coalesce($7, 'UTC'), $8)`,
      [input.name, input.description ?? null, input.startDate ?? null, input.endDate ?? null, input.defaultCurrency ?? null,
        input.defaultLanguage ?? null, input.defaultTimezone ?? null, userId, id],
    );
    if (input.destination) {
      await sql.query(`insert into public.destinations (trip_id, name, timezone, start_date, end_date) values ($1, $2, $3, $4, $5)`,
        [id, input.destination, input.defaultTimezone ?? null, input.startDate ?? null, input.endDate ?? null]);
    }
    if (input.startDate && input.endDate) {
      await sql.query(
        `insert into public.itinerary_days (trip_id, date, timezone)
         select $1, d::date, coalesce($4, 'UTC') from generate_series($2::date, $3::date, interval '1 day') d
         on conflict do nothing`,
        [id, input.startDate, input.endDate, input.defaultTimezone ?? null]);
    }
    return id;
  });
}

export async function updateTrip(db: Database, userId: string, tripId: string, input: Partial<TripInput>) {
  await db.asUser(userId, async (sql) => {
    const rows = await sql.query(
      `update public.trips set name = coalesce($2, name), description = coalesce($3, description),
         start_date = coalesce($4, start_date), end_date = coalesce($5, end_date),
         default_currency = coalesce($6, default_currency), default_language = coalesce($7, default_language),
         default_timezone = coalesce($8, default_timezone), updated_at = now()
       where id = $1 returning id`,
      [tripId, input.name ?? null, input.description ?? null, input.startDate ?? null, input.endDate ?? null,
        input.defaultCurrency ?? null, input.defaultLanguage ?? null, input.defaultTimezone ?? null]);
    if (rows.length === 0) throw new ChangeError("Trip not found or you can't edit it", 403);
  });
  await publish({ tripId, type: "trip.changed", actorId: userId });
}

export async function setArchived(db: Database, userId: string, tripId: string, archived: boolean) {
  await db.asUser(userId, async (sql) => {
    const rows = await sql.query(`update public.trips set status = $2, updated_at = now() where id = $1 returning id`,
      [tripId, archived ? "archived" : "active"]);
    if (rows.length === 0) throw new ChangeError("Trip not found or you can't edit it", 403);
  });
}

export async function deleteTrip(db: Database, userId: string, tripId: string) {
  await db.asUser(userId, async (sql) => {
    // Locked events block row deletes; the owner deleting the whole trip is the one exception.
    const trip = await getTrip(sql, tripId);
    if (!trip || trip.role !== "owner") throw new ChangeError("Only the trip owner can delete it", 403);
    await sql.query(`update public.itinerary_items set is_locked = false where trip_id = $1 and is_locked`, [tripId]);
    await sql.query(`delete from public.trips where id = $1`, [tripId]);
  });
}

/** Copies the plan (days, places, activities, constraints) into a new trip owned by the caller. */
export async function duplicateTrip(db: Database, userId: string, tripId: string, name?: string) {
  return db.asUser(userId, async (sql) => {
    const src = await getTrip(sql, tripId);
    if (!src) throw new ChangeError("Trip not found", 404);
    const newId = randomUUID();
    await sql.query(
      `insert into public.trips (id, name, description, start_date, end_date, default_currency, default_language, default_timezone, created_by)
       select $4, $2, description, start_date, end_date, default_currency, default_language, default_timezone, $3 from public.trips where id = $1`,
      [tripId, name ?? `${src.name} (copy)`, userId, newId]);
    await sql.query(`create temp table if not exists _map (old uuid primary key, new uuid not null) on commit drop`);
    await sql.query(`insert into public.destinations (trip_id, name, country, timezone, start_date, end_date, sort_order)
      select $2, name, country, timezone, start_date, end_date, sort_order from public.destinations where trip_id = $1`, [tripId, newId]);
    await sql.query(`insert into _map select id, gen_random_uuid() from public.locations where trip_id = $1`, [tripId]);
    await sql.query(`insert into public.locations (id, trip_id, name, address, lat, lng, coordinates_source, website, phone, provider_place_id,
        opening_hours, opening_hours_source, opening_hours_verified_at)
      select m.new, $1, name, address, lat, lng, coordinates_source, website, phone, provider_place_id, opening_hours, opening_hours_source,
        opening_hours_verified_at from public.locations l join _map m on m.old = l.id`, [newId]);
    await sql.query(`insert into _map select id, gen_random_uuid() from public.itinerary_days where trip_id = $1`, [tripId]);
    await sql.query(`insert into public.itinerary_days (id, trip_id, date, timezone, title, notes)
      select m.new, $1, date, timezone, title, notes from public.itinerary_days d join _map m on m.old = d.id`, [newId]);
    await sql.query(`insert into _map select id, gen_random_uuid() from public.itinerary_items where trip_id = $1`, [tripId]);
    await sql.query(`insert into public.itinerary_items (id, trip_id, day_id, title, category, start_time, end_time, position, location_id,
        admission_fee, reservation_info, notes, transport_mode, est_travel_minutes, estimated_cost, cost_currency, priority, status,
        is_locked, lock_reason, anchor, data_source, created_by)
      select m.new, $1, md.new, title, category, start_time, end_time, position, ml.new, admission_fee, reservation_info, notes,
        transport_mode, est_travel_minutes, estimated_cost, cost_currency, priority, status, is_locked, lock_reason, anchor, data_source, $2
      from public.itinerary_items i join _map m on m.old = i.id join _map md on md.old = i.day_id
      left join _map ml on ml.old = i.location_id`, [newId, userId]);
    await sql.query(`insert into public.scheduling_constraints (trip_id, day_id, kind, params, is_hard, description, created_by)
      select $2, md.new, kind, params, is_hard, description, $3 from public.scheduling_constraints c
      left join _map md on md.old = c.day_id where c.trip_id = $1`, [tripId, newId, userId]);
    return newId;
  });
}

export async function listParticipants(db: Database, userId: string, tripId: string) {
  return db.asUser(userId, (sql) =>
    sql.query<{ user_id: string; role: string; display_name: string; joined_at: string }>(
      `select p.user_id, p.role, pr.display_name, p.joined_at::text as joined_at
       from public.trip_participants p join public.profiles pr on pr.id = p.user_id
       where p.trip_id = $1 order by case p.role when 'owner' then 0 when 'editor' then 1 else 2 end, pr.display_name`, [tripId]));
}

export async function setParticipantRole(db: Database, userId: string, tripId: string, memberId: string, role: "owner" | "editor" | "viewer") {
  await db.asUser(userId, async (sql) => {
    const rows = await sql.query(`update public.trip_participants set role = $3 where trip_id = $1 and user_id = $2 returning user_id`,
      [tripId, memberId, role]);
    if (rows.length === 0) throw new ChangeError("Only the owner can change roles", 403);
    const owners = await sql.query(`select 1 from public.trip_participants where trip_id = $1 and role = 'owner'`, [tripId]);
    if (owners.length === 0) throw new ChangeError("A trip needs at least one owner", 409);
  });
}

export async function removeParticipant(db: Database, userId: string, tripId: string, memberId: string) {
  await db.asUser(userId, async (sql) => {
    const rows = await sql.query(`delete from public.trip_participants where trip_id = $1 and user_id = $2 returning user_id`, [tripId, memberId]);
    if (rows.length === 0) throw new ChangeError("Not allowed", 403);
    const owners = await sql.query(`select 1 from public.trip_participants where trip_id = $1 and role = 'owner'`, [tripId]);
    if (owners.length === 0) throw new ChangeError("A trip needs at least one owner", 409);
  });
}

const hashToken = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

/** Creates a shareable invite. The raw token is returned once and only its hash is stored. */
export async function createInvite(db: Database, userId: string, tripId: string, role: "editor" | "viewer", days = 14) {
  const token = randomBytes(24).toString("base64url");
  await db.asUser(userId, async (sql) => {
    const trip = await getTrip(sql, tripId);
    if (!trip || trip.role !== "owner") throw new ChangeError("Only the trip owner can invite people", 403);
    await sql.query(
      `insert into public.trip_invites (trip_id, role, token_hash, created_by, expires_at) values ($1, $2, $3, $4, now() + make_interval(days => $5))`,
      [tripId, role, hashToken(token), userId, days]);
  });
  return token;
}

export async function listInvites(db: Database, userId: string, tripId: string) {
  return db.asUser(userId, (sql) =>
    sql.query(`select id, role, uses, max_uses, expires_at::text as expires_at, revoked_at::text as revoked_at
               from public.trip_invites where trip_id = $1 order by created_at desc`, [tripId]));
}

export async function revokeInvite(db: Database, userId: string, tripId: string, inviteId: string) {
  await db.asUser(userId, (sql) =>
    sql.query(`update public.trip_invites set revoked_at = now() where id = $1 and trip_id = $2`, [inviteId, tripId]));
}

export async function acceptInvite(db: Database, userId: string, token: string): Promise<string> {
  return db.asUser(userId, async (sql) => {
    try {
      const rows = await sql.query<{ trip_id: string }>(`select public.accept_trip_invite($1) as trip_id`, [token]);
      return rows[0].trip_id;
    } catch (e) {
      throw new ChangeError((e as Error).message.includes("not found") ? "This invite link isn't valid." : "This invite link has expired or was revoked.", 400);
    }
  });
}
