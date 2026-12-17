/**
 * The hosted-database path (PostgresDatabase) against a real Postgres server.
 *
 * Skipped unless TEST_DATABASE_URL is set. Point it at a database whose role may create
 * databases; the test makes a throwaway database and drops it afterwards. Use a role that is
 * NOT a superuser (like Neon's default owner) to prove the setup needs no superuser rights:
 *
 *   createuser --createrole --createdb --login appowner
 *   TEST_DATABASE_URL=postgres://appowner@127.0.0.1:5432/postgres npm test
 */
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresDatabase } from "@/lib/db/postgres";
import { applyManualChange } from "@/lib/services/changeSets";
import { loadTripState } from "@/lib/services/repo";
import { DEMO_TRIP_ID, DEMO_USERS, seedForTests } from "@/lib/services/seed";
import { listTrips } from "@/lib/services/trips";

const base = process.env.TEST_DATABASE_URL;
const OWNER = DEMO_USERS[0].id, EDITOR = DEMO_USERS[1].id, VIEWER = DEMO_USERS[2].id;
const OUTSIDER = "00000000-0000-4000-8000-0000000000ff";

describe.skipIf(!base)("hosted Postgres (non-superuser owner)", () => {
  const name = `trippy_test_${randomBytes(4).toString("hex")}`;
  let admin: postgres.Sql;
  let url: string;
  let a: PostgresDatabase;
  let b: PostgresDatabase;

  beforeAll(async () => {
    admin = postgres(base!, { max: 1, onnotice: () => {} });
    await admin.unsafe(`create database ${name}`);
    const u = new URL(base!);
    u.pathname = `/${name}`;
    url = u.toString();
    // Two "serverless instances" starting at the same time against an empty database.
    a = new PostgresDatabase(url);
    b = new PostgresDatabase(url);
    await Promise.all([
      seedForTests(a),
      b.asService((sql) => sql.query(`select 1`)),
    ]);
    await a.asService((sql) =>
      sql.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, 'out@x.local', '{"display_name":"Outsider"}')`, [OUTSIDER]));
  });

  afterAll(async () => {
    await a?.close();
    await b?.close();
    await admin?.unsafe(`drop database if exists ${name} with (force)`);
    await admin?.end();
  });

  it("applies the migrations once, even with two instances starting together", async () => {
    const rows = await b.asService((sql) => sql.query<{ name: string }>(`select name from public._migrations order by name`));
    expect(rows.map((r) => r.name)).toEqual(["0001_init.sql", "local/00_auth_stub.sql"]);
    const third = new PostgresDatabase(url);
    expect(await third.asService((sql) => sql.query(`select count(*)::int as n from public._migrations`))).toEqual([{ n: 2 }]);
    await third.close();
  });

  it("enforces row-level security for each role", async () => {
    for (const u of [OWNER, EDITOR, VIEWER]) {
      expect((await b.asUser(u, (sql) => listTrips(sql))).map((t) => t.id)).toContain(DEMO_TRIP_ID);
    }
    expect(await b.asUser(OUTSIDER, (sql) => listTrips(sql))).toEqual([]);
    expect(await b.asUser(VIEWER, (sql) =>
      sql.query(`update public.itinerary_items set title = 'hacked' where trip_id = $1 returning id`, [DEMO_TRIP_ID]))).toEqual([]);
    await expect(b.asUser(OUTSIDER, (sql) =>
      sql.query(`insert into public.trip_participants (trip_id, user_id, role) values ($1, $2, 'owner')`, [DEMO_TRIP_ID, OUTSIDER]),
    )).rejects.toThrow(/row-level security/);
  });

  it("applies an editor's change and still protects locked events", async () => {
    const s = await b.asUser(EDITOR, (sql) => loadTripState(sql, DEMO_TRIP_ID));
    const lunch = s!.items.find((i) => i.title.startsWith("Lunch"))!;
    const dep = s!.items.find((i) => i.title === "Cruise departure")!;
    await applyManualChange(b, EDITOR, DEMO_TRIP_ID, [{ op: "update_item", itemId: lunch.id, fields: { notes: "Window seat" } }], "note");
    const after = await a.asUser(OWNER, (sql) => loadTripState(sql, DEMO_TRIP_ID));
    expect(after!.items.find((i) => i.id === lunch.id)!.notes).toBe("Window seat");
    await expect(a.asUser(OWNER, (sql) => sql.query(`update public.itinerary_items set start_time = '17:00' where id = $1`, [dep.id])))
      .rejects.toThrow(/locked event/);
  });
});
