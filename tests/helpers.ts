import { PGliteDatabase } from "@/lib/db/pglite";
import { DEMO_TRIP_ID, DEMO_USERS, seedForTests } from "@/lib/services/seed";
import { loadTripState } from "@/lib/services/repo";

export const OWNER: string = DEMO_USERS[0].id;
export const EDITOR: string = DEMO_USERS[1].id;
export const VIEWER: string = DEMO_USERS[2].id;
export const OUTSIDER = "00000000-0000-4000-8000-0000000000ff";
export const TRIP = DEMO_TRIP_ID;

export async function freshDb() {
  const db = PGliteDatabase.create();
  await seedForTests(db);
  await db.asService((sql) =>
    sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'out@x.local', '{"display_name":"Outsider"}')`, [OUTSIDER]));
  return db;
}

export async function state(db: PGliteDatabase, user = OWNER) {
  const s = await db.asUser(user, (sql) => loadTripState(sql, TRIP));
  if (!s) throw new Error("no state");
  return s;
}

export function byTitle(s: Awaited<ReturnType<typeof state>>, title: string) {
  const it = s.items.find((i) => i.title.toLowerCase().startsWith(title.toLowerCase()));
  if (!it) throw new Error(`no item ${title}`);
  return it;
}
