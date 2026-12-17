import type { Database } from "@/lib/db";
import { DEMO_USERS, ensureSeeded } from "@/lib/services/seed";
import type { GoogleIdentity } from "./google";
import { allowedEmails, ownerEmail } from "./session";

export type SignInOutcome =
  | { ok: true; userId: string; how: "returning" | "linked" | "claimed-owner" | "new" }
  | { ok: false; reason: "not_invited" };

/**
 * Finds or creates the trippy. account for a Google sign-in, and decides whether this person may
 * get in at all. In order:
 * 1. Someone who signed in with this Google account before.
 * 2. An existing account with the same (verified) email address: linked to this Google account.
 * 3. The owner (TRIPPY_OWNER_EMAIL) signing in for the first time takes over the original "Eyal"
 *    account, so the trips made before personal sign-in stay theirs.
 * 4. A new account, but only for an address in TRIPPY_ALLOWED_EMAILS or someone holding an
 *    invite link that can still be used. Everyone else is turned away.
 */
export async function signInWithGoogle(
  db: Database, who: GoogleIdentity, opts: { inviteToken?: string | null; owner?: string; allowed?: Set<string> } = {},
): Promise<SignInOutcome> {
  await ensureSeeded(db);
  const owner = opts.owner ?? ownerEmail();
  const allowed = opts.allowed ?? allowedEmails();
  return db.asService(async (sql) => {
    const link = async (userId: string) => {
      await sql.query(
        `insert into public.user_identities (provider, subject, user_id, email) values ('google', $1, $2, $3)
         on conflict (provider, subject) do update set last_sign_in_at = now(), email = excluded.email`,
        [who.sub, userId, who.email]);
    };

    const known = await sql.query<{ user_id: string }>(
      `select user_id from public.user_identities where provider = 'google' and subject = $1`, [who.sub]);
    if (known[0]) {
      await link(known[0].user_id);
      return { ok: true, userId: known[0].user_id, how: "returning" };
    }

    const sameEmail = await sql.query<{ id: string }>(`select id from auth.users where lower(email) = $1`, [who.email]);
    if (sameEmail[0]) {
      await link(sameEmail[0].id);
      return { ok: true, userId: sameEmail[0].id, how: "linked" };
    }

    if (owner && who.email === owner) {
      // Take over the original owner account only while it still has its placeholder address.
      const claimed = await sql.query<{ id: string }>(
        `update auth.users set email = $2 where id = $1 and email like '%@trippy.local' returning id`, [DEMO_USERS[0].id, who.email]);
      if (claimed[0]) {
        await link(claimed[0].id);
        return { ok: true, userId: claimed[0].id, how: "claimed-owner" };
      }
    }

    let invited = false;
    if (opts.inviteToken) {
      const r = await sql.query<{ usable: boolean }>(`select public.invite_is_usable($1) as usable`, [opts.inviteToken]);
      invited = !!r[0]?.usable;
    }
    if (!(invited || allowed.has(who.email) || who.email === owner)) return { ok: false, reason: "not_invited" };

    const created = await sql.query<{ id: string }>(
      `insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id`,
      [who.email, JSON.stringify({ display_name: who.name ?? who.email.split("@")[0] })]);
    await link(created[0].id);
    return { ok: true, userId: created[0].id, how: "new" };
  });
}
