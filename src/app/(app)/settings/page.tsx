import { redirect } from "next/navigation";
import { SettingsPage } from "@/components/SettingsPage";
import { getSessionUser } from "@/lib/auth/session";

export const metadata = { title: "Settings" };

export default async function Page() {
  const user = await getSessionUser();
  if (!user) redirect("/signin");
  return <SettingsPage user={user} />;
}
