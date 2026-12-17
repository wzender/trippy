import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { Providers } from "@/components/Providers";
import { ServiceWorker } from "@/components/ServiceWorker";
import { isLocale, RTL } from "@/lib/i18n/dictionaries";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "trippy.", template: "%s · trippy." },
  description: "Plan together. Explore smarter.",
  applicationName: "trippy.",
  appleWebApp: { capable: true, title: "trippy.", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#0f6e65" }, { media: "(prefers-color-scheme: dark)", color: "#0c0a09" }],
  width: "device-width",
  initialScale: 1,
};

// Applies the saved theme before first paint so dark mode doesn't flash.
const themeScript = `try{var t=localStorage.getItem("trippy.theme")||"system";if(t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const saved = (await cookies()).get("trippy_locale")?.value;
  // Set by src/proxy.ts; the Content Security Policy only runs inline scripts that carry it.
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const locale = isLocale(saved) ? saved : "en";
  return (
    <html lang={locale} dir={RTL[locale] ? "rtl" : "ltr"} className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full">
        <Providers initialLocale={locale}>{children}</Providers>
        <ServiceWorker />
      </body>
    </html>
  );
}
