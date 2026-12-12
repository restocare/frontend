import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { themeInitScript } from "@/src/lib/theme";

// Admin console (dashboard + login) config, kept out of the root layout so
// the storefront isn't served the admin's dark theme or "RestoCare Admin"
// title/noindex defaults. Lives here until the admin console moves to
// admin.restocare.in.
export const metadata: Metadata = {
  title: { absolute: "Restocare Admin" },
  robots: { index: false, follow: false },
  // Installable as an app (Chrome/Edge "Install", iOS "Add to Home Screen"):
  // the manifest is linked only here, so the storefront is not offered as one.
  manifest: "/admin.webmanifest",
  appleWebApp: {
    capable: true,
    title: "RC Admin",
    statusBarStyle: "black-translucent",
  },
  icons: { apple: "/admin-icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#070b18",
  width: "device-width",
  initialScale: 1,
  // The console is a dense data UI; pinch-zoom stays on for accessibility.
  viewportFit: "cover",
};

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      {children}
    </>
  );
}
