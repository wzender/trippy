import { randomBytes } from "node:crypto";
import postgres from "postgres";
import type { Database } from "@/lib/db";
import { PGliteDatabase } from "@/lib/db/pglite";
import { PostgresDatabase } from "@/lib/db/postgres";
import { DEMO_TRIP_ID, DEMO_USERS, seedForTests } from "@/lib/services/seed";
import { loadTripState } from "@/lib/services/repo";

export const OWNER: string = DEMO_USERS[0].id;
export const EDITOR: string = DEMO_USERS[1].id;
export const VIEWER: string = DEMO_USERS[2].id;
export const OUTSIDER = "00000000-0000-4000-8000-0000000000ff";
export const TRIP = DEMO_TRIP_ID;

/**
 * A fresh, seeded database. In-memory PGlite by default. With TRIPPY_TEST_BACKEND=postgres and
 * TEST_DATABASE_URL set, a throwaway database on that Postgres server instead (dropped on close),
 * so the same tests also cover the hosted-database adapter.
 */
async function emptyDb(): Promise<Database> {
  const base = process.env.TEST_DATABASE_URL;
  if (process.env.TRIPPY_TEST_BACKEND !== "postgres" || !base) return PGliteDatabase.create();
  const name = `trippy_test_${randomBytes(4).toString("hex")}`;
  const admin = postgres(base, { max: 1, onnotice: () => {} });
  await admin.unsafe(`create database ${name}`);
  const u = new URL(base);
  u.pathname = `/${name}`;
  const db = new PostgresDatabase(u.toString());
  const close = db.close.bind(db);
  db.close = async () => {
    await close();
    await admin.unsafe(`drop database if exists ${name} with (force)`);
    await admin.end();
  };
  return db;
}

export async function freshDb(): Promise<Database> {
  const db = await emptyDb();
  await seedForTests(db);
  await db.asService((sql) =>
    sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'out@x.local', '{"display_name":"Outsider"}')`, [OUTSIDER]));
  return db;
}

export async function state(db: Database, user = OWNER) {
  const s = await db.asUser(user, (sql) => loadTripState(sql, TRIP));
  if (!s) throw new Error("no state");
  return s;
}

export function byTitle(s: Awaited<ReturnType<typeof state>>, title: string) {
  const it = s.items.find((i) => i.title.toLowerCase().startsWith(title.toLowerCase()));
  if (!it) throw new Error(`no item ${title}`);
  return it;
}
