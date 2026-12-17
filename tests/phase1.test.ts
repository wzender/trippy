import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "@/lib/db";
import { listenDatabaseUrl } from "@/lib/db/config";
import { authorizationUrl, checkIdTokenClaims, exchangeCode, GoogleSignInError, inviteTokenFromNext, newPendingSignIn, safeNext, TOKEN_ENDPOINT } from "@/lib/auth/google";
import { signInWithGoogle } from "@/lib/auth/accounts";
import { openJson, sealJson, sign, verify } from "@/lib/auth/session";
import { hit, enforce, RateLimitError } from "@/lib/security/rateLimit";
import { contentSecurityPolicy } from "@/lib/security/headers";
import { parseNotification } from "@/lib/realtime/bus";
import { applyManualChange, proposeChange } from "@/lib/services/changeSets";
import { createInvite } from "@/lib/services/trips";
import { DEMO_USERS } from "@/lib/services/seed";
import { memoryStore, queueChange, syncPending, withPending } from "@/lib/client/offline";
import { byTitle, EDITOR, freshDb, OWNER, state, TRIP, VIEWER } from "./helpers";

const cfg = { clientId: "client-123.apps.googleusercontent.com", clientSecret: "secret" };
const NOW = Date.UTC(2026, 11, 17, 12);

function claims(over: Record<string, unknown> = {}) {
  return {
    iss: "https://accounts.google.com", aud: cfg.clientId, sub: "1001", email: "Dana@Example.com", email_verified: true,
    name: "Dana", nonce: "n-1", iat: NOW / 1000 - 10, exp: NOW / 1000 + 3600, ...over,
  };
}

function idToken(c: Record<string, unknown>) {
  const b = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b({ alg: "RS256" })}.${b(c)}.sig`;
}

describe("Google sign-in: request and ID token checks", () => {
  it("builds an authorization URL with PKCE, state and nonce", () => {
    const p = newPendingSignIn("/trips", NOW);
    const u = new URL(authorizationUrl(cfg, p, "https://trippy.example/api/auth/google/callback"));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("client_id")).toBe(cfg.clientId);
    expect(u.searchParams.get("state")).toBe(p.state);
    expect(u.searchParams.get("nonce")).toBe(p.nonce);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("code_challenge")).not.toBe(p.verifier);
    expect(u.searchParams.get("scope")).toBe("openid email profile");
    expect(p.exp).toBe(NOW / 1000 + 600);
  });

  it("accepts a valid token and normalises the email", () => {
    expect(checkIdTokenClaims(claims(), cfg, "n-1", NOW)).toEqual({ sub: "1001", email: "dana@example.com", name: "Dana" });
  });

  it.each([
    ["another issuer", { iss: "https://evil.example" }, "failed"],
    ["another app", { aud: "other-client" }, "failed"],
    ["expired", { exp: NOW / 1000 - 3600 }, "failed"],
    ["wrong nonce", { nonce: "replayed" }, "failed"],
    ["unverified email", { email_verified: false }, "unverified"],
    ["no email", { email: undefined }, "unverified"],
  ])("refuses a token from %s", (_label, over, code) => {
    try {
      checkIdTokenClaims(claims(over), cfg, "n-1", NOW);
      throw new Error("accepted");
    } catch (e) {
      expect(e).toBeInstanceOf(GoogleSignInError);
      expect((e as GoogleSignInError).code).toBe(code);
    }
  });

  it("exchanges the code with the verifier and reads the ID token", async () => {
    const pending = { ...newPendingSignIn("/trips"), nonce: "n-now" };
    let sent: URLSearchParams | null = null;
    const fake = (async (url: string, init: RequestInit) => {
      expect(url).toBe(TOKEN_ENDPOINT);
      sent = new URLSearchParams(String(init.body));
      const now = Math.floor(Date.now() / 1000);
      return new Response(JSON.stringify({ id_token: idToken(claims({ nonce: "n-now", iat: now, exp: now + 3600 })) }), { status: 200 });
    }) as unknown as typeof fetch;
    const who = await exchangeCode(cfg, "the-code", pending, "https://x/cb", fake);
    expect(who.email).toBe("dana@example.com");
    expect(sent!.get("code_verifier")).toBe(pending.verifier);
    expect(sent!.get("grant_type")).toBe("authorization_code");
    expect(sent!.get("redirect_uri")).toBe("https://x/cb");
  });

  it("reports Google's refusal", async () => {
    const fake = (async () => new Response(JSON.stringify({ error: "invalid_grant", error_description: "Bad Request" }), { status: 400 })) as unknown as typeof fetch;
    await expect(exchangeCode(cfg, "c", newPendingSignIn("/"), "https://x/cb", fake)).rejects.toThrow(/invalid_grant/);
  });

  it("only returns to same-site paths and reads invite tokens", () => {
    expect(safeNext("/trips/1")).toBe("/trips/1");
    expect(safeNext("//evil.example")).toBe("/trips");
    expect(safeNext("/\\evil.example")).toBe("/trips");
    expect(safeNext("https://evil.example")).toBe("/trips");
    expect(inviteTokenFromNext("/invite/abcdefghijklmnop")).toBe("abcdefghijklmnop");
    expect(inviteTokenFromNext("/invite/../x")).toBeNull();
  });
});

describe("session cookies", () => {
  it("signs, verifies and expires", () => {
    const id = DEMO_USERS[0].id;
    const v = sign(id, NOW);
    expect(verify(v, NOW)).toBe(id);
    expect(verify(v, NOW + 31 * 86400_000)).toBeNull();
    expect(verify(v.replace(/.$/, (c) => (c === "A" ? "B" : "A")), NOW)).toBeNull();
    expect(verify(`${DEMO_USERS[1].id}.${v.split(".").slice(1).join(".")}`, NOW)).toBeNull();
  });

  it("seals small JSON values against tampering", () => {
    const s = sealJson("oauth", { state: "a" });
    expect(openJson("oauth", s)).toEqual({ state: "a" });
    expect(openJson("session", s)).toBeNull();
    expect(openJson("oauth", `x${s}`)).toBeNull();
  });
});

describe("who may sign in with Google", () => {
  let db: Database;
  beforeAll(async () => { db = await freshDb(); });
  afterAll(async () => { await db.close(); });
  const who = (sub: string, email: string) => ({ sub, email, name: null });

  it("lets the owner take over the original account, so existing trips stay theirs", async () => {
    const r = await signInWithGoogle(db, who("g-owner", "eyal@example.com"), { owner: "eyal@example.com", allowed: new Set() });
    expect(r).toEqual({ ok: true, userId: OWNER, how: "claimed-owner" });
    const again = await signInWithGoogle(db, who("g-owner", "eyal@example.com"), { owner: "eyal@example.com", allowed: new Set() });
    expect(again).toEqual({ ok: true, userId: OWNER, how: "returning" });
  });

  it("turns away strangers", async () => {
    const r = await signInWithGoogle(db, who("g-stranger", "stranger@example.com"), { owner: "eyal@example.com", allowed: new Set() });
    expect(r).toEqual({ ok: false, reason: "not_invited" });
  });

  it("lets in an allowed address and someone holding a working invite link", async () => {
    const a = await signInWithGoogle(db, who("g-mom", "mom@example.com"), { owner: "eyal@example.com", allowed: new Set(["mom@example.com"]) });
    expect(a).toMatchObject({ ok: true, how: "new" });
    const token = await createInvite(db, OWNER, TRIP, "editor");
    const b = await signInWithGoogle(db, who("g-kid", "kid@example.com"), { inviteToken: token, owner: "eyal@example.com", allowed: new Set() });
    expect(b).toMatchObject({ ok: true, how: "new" });
    const fake = await signInWithGoogle(db, who("g-x", "x@example.com"), { inviteToken: "not-a-real-token-123", owner: "eyal@example.com", allowed: new Set() });
    expect(fake).toEqual({ ok: false, reason: "not_invited" });
  });

  it("links a Google account to an existing account with the same address", async () => {
    const r = await signInWithGoogle(db, who("g-other-device", "mom@example.com"), { allowed: new Set() });
    expect(r).toMatchObject({ ok: true, how: "linked" });
  });
});

describe("rate limits", () => {
  let db: Database;
  beforeAll(async () => { db = await freshDb(); });
  afterAll(async () => { await db.close(); });

  it("counts hits per key within a window and refuses past the limit", async () => {
    for (let i = 0; i < 3; i++) expect((await hit(db, "t:a", 3, 600)).ok).toBe(true);
    const over = await hit(db, "t:a", 3, 600);
    expect(over.ok).toBe(false);
    expect(over.retryAfter).toBeGreaterThan(0);
    expect((await hit(db, "t:b", 3, 600)).ok).toBe(true);
    await expect(enforce(db, "t:a", 3, 600)).rejects.toBeInstanceOf(RateLimitError);
  });

  it("is not readable or writable by signed-in people directly", async () => {
    await expect(db.asUser(EDITOR, (sql) => sql.query(`delete from public.rate_limits`))).rejects.toThrow();
    await expect(db.asUser(EDITOR, (sql) => sql.query(`select * from public.user_identities`))).rejects.toThrow();
  });
});

describe("change history is append-only for editors", () => {
  let db: Database;
  let csId: string;
  beforeAll(async () => {
    db = await freshDb();
    const s = await state(db);
    const lunch = byTitle(s, "Lunch");
    const r = await applyManualChange(db, EDITOR, TRIP, [{ op: "update_item", itemId: lunch.id, fields: { notes: "window table" } }], "Note");
    csId = r.id;
  });
  afterAll(async () => { await db.close(); });

  it("refuses rewriting what a change did or who made it", async () => {
    await expect(db.asUser(EDITOR, (sql) => sql.query(`update public.change_sets set ops = '[]'::jsonb where id = $1`, [csId]))).rejects.toThrow();
    await expect(db.asUser(EDITOR, (sql) => sql.query(`update public.change_sets set created_by = $2 where id = $1`, [csId, OWNER]))).rejects.toThrow();
    await expect(db.asUser(EDITOR, (sql) => sql.query(`update public.change_sets set status = 'proposed' where id = $1`, [csId]))).rejects.toThrow();
  });

  it("refuses deleting history", async () => {
    await expect(db.asUser(EDITOR, (sql) => sql.query(`delete from public.change_sets where id = $1`, [csId]))).rejects.toThrow();
  });

  it("refuses forging another person's change or audit entry", async () => {
    await expect(db.asUser(EDITOR, (sql) => sql.query(
      `insert into public.change_sets (trip_id, source, status, summary, ops, inverse_ops, created_by) values ($1, 'manual', 'proposed', 'x', '[]', '[]', $2)`,
      [TRIP, OWNER]))).rejects.toThrow();
    await expect(db.asUser(EDITOR, (sql) => sql.query(
      `insert into public.audit_logs (trip_id, actor_id, source, action, entity_type) values ($1, $2, 'manual', 'x', 'item')`,
      [TRIP, OWNER]))).rejects.toThrow();
  });

  it("still lets the app propose, approve and undo", async () => {
    const s = await state(db);
    const p = await proposeChange(db, EDITOR, TRIP, [{ op: "update_item", itemId: byTitle(s, "Lunch").id, fields: { notes: "patio" } }], "AI idea", null);
    expect(p.id).toBeTruthy();
    await expect(db.asUser(VIEWER, (sql) => sql.query(`update public.change_sets set status = 'rejected' where id = $1`, [p.id]))).resolves.toBeDefined();
    const after = await db.asService((sql) => sql.query<{ status: string }>(`select status from public.change_sets where id = $1`, [p.id]));
    expect(after[0].status).toBe("proposed"); // a viewer's update matches no rows
  });
});

describe("offline edits: saved once, refused when stale", () => {
  let db: Database;
  beforeAll(async () => { db = await freshDb(); });
  afterAll(async () => { await db.close(); });

  it("applies an edit sent twice with the same id only once", async () => {
    const s = await state(db);
    const lunch = byTitle(s, "Lunch");
    const id = crypto.randomUUID();
    const ops = [{ op: "update_item" as const, itemId: lunch.id, fields: { notes: "once" } }];
    const a = await applyManualChange(db, EDITOR, TRIP, ops, "Once", { clientChangeId: id });
    const b = await applyManualChange(db, EDITOR, TRIP, ops, "Once", { clientChangeId: id });
    expect(b.id).toBe(a.id);
    expect(b.duplicate).toBe(true);
    const n = await db.asService((sql) => sql.query<{ n: number }>(`select count(*)::int as n from public.change_sets where client_change_id = $1`, [id]));
    expect(n[0].n).toBe(1);
  });

  it("refuses an offline edit to something another person changed meanwhile", async () => {
    const s = await state(db);
    const lunch = byTitle(s, "Lunch");
    const queued = queueChange(s, [{ op: "update_item", itemId: lunch.id, fields: { notes: "from the car" } }], "Offline note");
    expect(queued.ok).toBe(true);
    await applyManualChange(db, OWNER, TRIP, [{ op: "update_item", itemId: lunch.id, fields: { notes: "owner's note" } }], "Owner");
    if (!queued.ok) return;
    await expect(applyManualChange(db, EDITOR, TRIP, queued.change.ops, queued.change.summary, {
      clientChangeId: queued.change.clientChangeId, expectedVersions: queued.change.expectedVersions,
    })).rejects.toMatchObject({ status: 409 });
  });

  it("queues, shows and sends edits in order, stopping at a refusal", async () => {
    const s = await state(db);
    const lunch = byTitle(s, "Lunch");
    const store = memoryStore();
    const one = queueChange(s, [{ op: "update_item", itemId: lunch.id, fields: { notes: "one" } }], "One", new Date(NOW));
    const two = queueChange(s, [{ op: "update_item", itemId: lunch.id, fields: { notes: "two" } }], "Two", new Date(NOW + 1000));
    if (!one.ok || !two.ok) throw new Error("not queued");
    await store.putPending(two.change);
    await store.putPending(one.change);
    const shown = withPending(s, await store.listPending(TRIP));
    expect(shown.state.items.find((i) => i.id === lunch.id)?.notes).toBe("two");

    const sent: string[] = [];
    const offline = await syncPending(store, TRIP, async () => "offline");
    expect(offline).toEqual({ saved: 0, remaining: 2 });
    const r = await syncPending(store, TRIP, async (c) => { sent.push(c.summary); return sent.length === 1 ? "saved" : { refused: "Someone changed Lunch" }; });
    expect(sent).toEqual(["One", "Two"]);
    expect(r.saved).toBe(1);
    expect(r.conflict?.summary).toBe("Two");
    expect((await store.listPending(TRIP))[0].conflict).toBe("Someone changed Lunch");
  });

  it("refuses to queue an edit the rules block", async () => {
    const s = await state(db);
    const locked = s.items.find((i) => i.isLocked);
    if (!locked) return;
    const q = queueChange(s, [{ op: "update_item", itemId: locked.id, fields: { startTime: "05:00" } }], "Move locked");
    expect(q.ok).toBe(false);
  });
});

describe("live updates and page protection", () => {
  it("ignores its own and malformed notifications", () => {
    const tripId = TRIP;
    expect(parseNotification(JSON.stringify({ tripId, type: "trip.changed", origin: "me" }), "me")).toBeNull();
    expect(parseNotification(JSON.stringify({ tripId, type: "trip.changed", origin: "other" }), "me")).toMatchObject({ tripId, type: "trip.changed" });
    expect(parseNotification("{not json", "me")).toBeNull();
    expect(parseNotification(JSON.stringify({ tripId, type: "drop_tables" }), "me")).toBeNull();
  });

  it("finds a direct database address for listening", () => {
    const saved = { ...process.env };
    try {
      delete process.env.DATABASE_URL_UNPOOLED;
      delete process.env.POSTGRES_URL_NON_POOLING;
      process.env.DATABASE_URL = "postgres://u:p@ep-cool-1-pooler.eu-central-1.aws.neon.tech/db?sslmode=require";
      expect(listenDatabaseUrl()).toBe("postgres://u:p@ep-cool-1.eu-central-1.aws.neon.tech/db?sslmode=require");
      process.env.DATABASE_URL = "postgres://u:p@aws-0-eu.pooler.supabase.com:6543/postgres";
      expect(listenDatabaseUrl()).toBeUndefined();
      process.env.DATABASE_URL_UNPOOLED = "postgres://direct/db";
      expect(listenDatabaseUrl()).toBe("postgres://direct/db");
    } finally {
      process.env = saved;
    }
  });

  it("only runs this site's scripts and frames Google's map only", () => {
    const csp = contentSecurityPolicy("abc", false);
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic'");
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("frame-src https://www.google.com");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(contentSecurityPolicy("abc", true)).toContain("'unsafe-eval'");
  });
});
