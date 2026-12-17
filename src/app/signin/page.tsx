import { listLocalUsers, signInMode } from "@/lib/auth/session";
import { SignIn } from "@/components/SignIn";

export const metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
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
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/trips";
  return <SignIn mode={mode} users={users} next={safeNext} setupError={setupError} />;
}
