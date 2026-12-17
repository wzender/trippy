import { redirect } from "next/navigation";
import { AcceptInvite } from "@/components/AcceptInvite";
import { getSessionUser } from "@/lib/auth/session";

export const metadata = { title: "Join a trip" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const user = await getSessionUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(`/invite/${token}`)}`);
  return <AcceptInvite token={token} />;
}
