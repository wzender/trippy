import type { Database, Sql } from "@/lib/db";

/** Local demo travellers (local development sign-in only). */
export const DEMO_USERS = [
  { id: "00000000-0000-4000-8000-000000000001", email: "eyal@trippy.local", name: "Eyal" },
  { id: "00000000-0000-4000-8000-000000000002", email: "family@trippy.local", name: "Family member (demo editor)" },
  { id: "00000000-0000-4000-8000-000000000003", email: "guest@trippy.local", name: "Guest (demo viewer)" },
] as const;

export const DEMO_TRIP_ID = "00000000-0000-4000-8000-00000000a001";
const DAY = "2027-04-12";

const APPROX = "approximate, entered for the demo; not verified";
const USER_SAMPLE = "user-provided sample itinerary";

const LOCATIONS = {
  port: { name: "Omaezaki Port", address: "Omaezaki, Shizuoka, Japan", lat: 34.6177, lng: 138.2188 },
  museum: {
    name: "Hamaoka Nuclear Exhibition Center", address: "5561 Sakura, Omaezaki, Shizuoka, Japan", lat: 34.6262, lng: 138.1446,
    website: "https://www.chuden.co.jp/hamaoka-pr/",
    hours: { weekly: Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, [["09:00", "17:00"]]])),
      notes: "09:00–17:00 as provided in the sample itinerary. Closed days were not provided; check before the trip." },
  },
  cape: { name: "Omaezaki Lighthouse and Cape", address: "Omaezaki, Shizuoka, Japan", lat: 34.5951, lng: 138.2263 },
  nabura: { name: "Nabura Market (Omaezaki fish market)", address: "Omaezaki, Shizuoka, Japan", lat: 34.6191, lng: 138.2161 },
  marine: { name: "Marine Park Omaezaki", address: "Omaezaki, Shizuoka, Japan", lat: 34.6208, lng: 138.2205 },
} as const;

type LocKey = keyof typeof LOCATIONS;
interface SeedItem {
  title: string; category: string; start: string; end: string | null; loc?: LocKey; locked?: boolean; anchor?: "arrival" | "departure";
  lockReason?: string; mode?: string; travel?: number; fee?: string; notes?: string; priority?: string; status?: string;
}

const ITEMS: SeedItem[] = [
  { title: "Cruise arrival at Omaezaki Port", category: "cruise", start: "07:00", end: null, loc: "port", locked: true, anchor: "arrival",
    lockReason: "Cruise schedule", status: "booked" },
  { title: "Disembarkation", category: "cruise", start: "07:30", end: "08:00", loc: "port" },
  { title: "Drive to Hamaoka Nuclear Exhibition Center", category: "transportation", start: "08:00", end: "08:20", mode: "drive", travel: 20,
    notes: "Travel time from the sample itinerary; not verified." },
  { title: "Flexible waiting time before opening", category: "free_time", start: "08:20", end: "09:00", loc: "museum" },
  { title: "Hamaoka Nuclear Exhibition Center", category: "museum", start: "09:00", end: "10:30", loc: "museum", fee: "Free", priority: "must" },
  { title: "Drive toward Omaezaki Cape", category: "transportation", start: "10:30", end: "11:00", mode: "drive", travel: 30 },
  { title: "Omaezaki Lighthouse and Cape", category: "attraction", start: "11:00", end: "11:45", loc: "cape", priority: "high" },
  { title: "Drive to Nabura Market", category: "transportation", start: "11:45", end: "12:00", mode: "drive", travel: 15 },
  { title: "Lunch near Nabura Fish Market", category: "restaurant", start: "12:00", end: "13:30", loc: "nabura" },
  { title: "Marine Park Omaezaki", category: "attraction", start: "13:30", end: "14:15", loc: "marine" },
  { title: "Free time", category: "free_time", start: "14:15", end: "14:45" },
  { title: "Return to Omaezaki Port", category: "transportation", start: "14:45", end: "15:00", mode: "drive", travel: 15 },
  { title: "Cruise departure", category: "cruise", start: "16:00", end: null, loc: "port", locked: true, anchor: "departure",
    lockReason: "Cruise schedule", status: "booked" },
];

async function insertDemoTrip(sql: Sql, ownerId: string) {
  await sql.query(
    `insert into public.trips (id, name, description, start_date, end_date, default_currency, default_language, default_timezone, created_by)
     values ($1, 'Japan Cruise — April 2027', 'Demonstration trip: a port day in Omaezaki, Shizuoka.', $2, $2, 'JPY', 'en', 'Asia/Tokyo', $3)`,
    [DEMO_TRIP_ID, DAY, ownerId]);
  await sql.query(`insert into public.destinations (trip_id, name, country, timezone, start_date, end_date)
     values ($1, 'Omaezaki', 'Japan', 'Asia/Tokyo', $2, $2)`, [DEMO_TRIP_ID, DAY]);
  const day = await sql.query<{ id: string }>(
    `insert into public.itinerary_days (trip_id, date, timezone, title) values ($1, $2, 'Asia/Tokyo', 'Omaezaki port day') returning id`,
    [DEMO_TRIP_ID, DAY]);
  const dayId = day[0].id;

  const locIds: Partial<Record<LocKey, string>> = {};
  for (const [key, l] of Object.entries(LOCATIONS) as [LocKey, (typeof LOCATIONS)[LocKey]][]) {
    const hours = "hours" in l ? l.hours : null;
    const rows = await sql.query<{ id: string }>(
      `insert into public.locations (trip_id, name, address, lat, lng, coordinates_source, website, opening_hours, opening_hours_source)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning id`,
      [DEMO_TRIP_ID, l.name, l.address, l.lat, l.lng, APPROX, "website" in l ? l.website : null,
        hours ? JSON.stringify(hours) : null, hours ? USER_SAMPLE : null]);
    locIds[key] = rows[0].id;
  }

  let position = 0;
  for (const it of ITEMS) {
    await sql.query(
      `insert into public.itinerary_items (trip_id, day_id, title, category, start_time, end_time, position, location_id, admission_fee,
         notes, transport_mode, est_travel_minutes, priority, status, is_locked, lock_reason, anchor, data_source, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
      [DEMO_TRIP_ID, dayId, it.title, it.category, it.start, it.end, position++, it.loc ? locIds[it.loc] : null, it.fee ?? null,
        it.notes ?? null, it.mode ?? null, it.travel ?? null, it.priority ?? "normal", it.status ?? "planned", it.locked ?? false,
        it.lockReason ?? null, it.anchor ?? null, USER_SAMPLE, ownerId]);
  }

  await sql.query(
    `insert into public.scheduling_constraints (trip_id, day_id, kind, params, is_hard, description, created_by) values
     ($1, $2, 'return_by', '{"time": "15:00"}', true, 'Back at Omaezaki Port by 15:00, an hour before the 16:00 departure', $3),
     ($1, $2, 'meal_window', '{"meal": "lunch", "from": "11:30", "to": "14:00"}', false, 'Lunch between 11:30 and 14:00', $3)`,
    [DEMO_TRIP_ID, dayId, ownerId]);
}

/** Creates the local demo travellers and the Japan demo trip once. */
export async function ensureSeeded(db: Database) {
  const g = globalThis as unknown as { __trippySeeded?: Promise<void> };
  if (!g.__trippySeeded) {
    g.__trippySeeded = db.asService(async (sql) => {
      // Several serverless instances may start at once; only one seeds.
      await sql.query(`select pg_advisory_xact_lock(724031002)`);
      const exists = await sql.query(`select 1 from auth.users where id = $1`, [DEMO_USERS[0].id]);
      if (exists.length) return;
      for (const u of DEMO_USERS) {
        await sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`,
          [u.id, u.email, JSON.stringify({ display_name: u.name })]);
      }
      await insertDemoTrip(sql, DEMO_USERS[0].id);
      await sql.query(`insert into public.trip_participants (trip_id, user_id, role) values ($1, $2, 'editor'), ($1, $3, 'viewer')`,
        [DEMO_TRIP_ID, DEMO_USERS[1].id, DEMO_USERS[2].id]);
    }).catch((e) => {
      g.__trippySeeded = undefined;
      throw e;
    });
  }
  return g.__trippySeeded;
}

/** Puts the demo trip back to its original state (local development only). */
export async function resetDemoTrip(db: Database) {
  await db.asService(async (sql) => {
    await sql.query(`update public.itinerary_items set is_locked = false where trip_id = $1`, [DEMO_TRIP_ID]);
    await sql.query(`delete from public.trips where id = $1`, [DEMO_TRIP_ID]);
    await insertDemoTrip(sql, DEMO_USERS[0].id);
    await sql.query(`insert into public.trip_participants (trip_id, user_id, role) values ($1, $2, 'editor'), ($1, $3, 'viewer')
                     on conflict do nothing`, [DEMO_TRIP_ID, DEMO_USERS[1].id, DEMO_USERS[2].id]);
  });
}

/** For tests: a fresh demo trip in a fresh database. */
export async function seedForTests(db: Database) {
  const g = globalThis as unknown as { __trippySeeded?: Promise<void> };
  g.__trippySeeded = undefined;
  await ensureSeeded(db);
  g.__trippySeeded = undefined;
}
