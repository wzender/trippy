import { listLocalUsers, localAuthEnabled } from "@/lib/auth/session";
import { SignIn } from "@/components/SignIn";

export const metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const enabled = localAuthEnabled();
  const users = enabled ? await listLocalUsers() : [];
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/trips";
  return <SignIn enabled={enabled} users={users.map((u) => ({ id: u.id, name: u.display_name }))} next={safeNext} />;
}
