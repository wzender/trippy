import { Suspense } from "react";
import { AssistantPage } from "@/components/trip/AssistantPage";

export const metadata = { title: "AI Assistant" };

export default function Page() {
  return <Suspense><AssistantPage /></Suspense>;
}
