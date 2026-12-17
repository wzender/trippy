import { inviteTokenFromNext, safeNext } from "@/lib/auth/google";
import { listLocalUsers, signInMode } from "@/lib/auth/session";
import { SignIn } from "@/components/SignIn";
import { isSignInError } from "@/lib/auth/signInErrors";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  const mode = signInMode();
  let users: { id: string; name: string }[] = [];
  let setupError: string | null = null;
  if (mode === "local") {
    try {
      users = (await listLocalUsers()).map((u) => ({ id: u.id, name: u.display_name }));
    } catch (e) {
      setupError = e instanceof Error ? e.message : String(e);
    }
  }
  const target = safeNext(next);
  return (
    <SignIn mode={mode} users={users} next={target} setupError={setupError}
      signInError={isSignInError(error) ? error : null} invited={!!inviteTokenFromNext(target)} />
  );
}
