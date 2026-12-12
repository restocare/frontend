"use client";

import { useEffect, useState } from "react";
import { SmartphoneIcon } from "@/src/components/icons";

/**
 * "Install app" for the admin console as a PWA (public/admin.webmanifest).
 * Chrome and Edge (desktop and Android) fire `beforeinstallprompt` when the
 * page is installable; the button holds that event and opens the native
 * prompt on tap. Hidden once the console runs as an installed app, and on
 * browsers that never fire the event (Safari, Firefox): there the browser's
 * own "Add to Home Screen" / "Add to Dock" menu is the way in.
 */
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function InstallAppButton({ collapsed }: { collapsed: boolean }) {
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (standalone) return;
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPrompt(e as InstallPromptEvent);
    };
    const onInstalled = () => setPrompt(null);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!prompt) return null;

  const install = async () => {
    await prompt.prompt();
    const { outcome } = await prompt.userChoice;
    if (outcome === "accepted") setPrompt(null);
  };

  return (
    <button
      type="button"
      onClick={install}
      title={collapsed ? "Install app" : undefined}
      className={[
        "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-primary/10 hover:text-primary",
        collapsed ? "lg:justify-center" : "",
      ].join(" ")}
    >
      <SmartphoneIcon className="h-5 w-5 shrink-0" />
      {!collapsed && <span>Install app</span>}
    </button>
  );
}
