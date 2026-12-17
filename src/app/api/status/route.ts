import { withUser } from "@/lib/auth/api";
import { getServiceStatus } from "@/lib/status";

export const GET = withUser(async () => getServiceStatus());
