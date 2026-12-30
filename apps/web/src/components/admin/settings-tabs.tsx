"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Box, Globe, Home, Layers, LayoutTemplate, Palette, PanelTop, Search, Server, Stamp } from "lucide-react";

const TABS = [
  { href: "/doraadmin/settings", label: "Home page", icon: Home },
  { href: "/doraadmin/settings/templates", label: "Templates page", icon: LayoutTemplate },
  { href: "/doraadmin/settings/header-footer", label: "Header and footer", icon: PanelTop },
  { href: "/doraadmin/settings/identity", label: "Site Identity", icon: Globe },
  { href: "/doraadmin/settings/seo", label: "SEO", icon: Search },
  { href: "/doraadmin/settings/svg-colors", label: "SVG Dieline Color", icon: Palette },
  { href: "/doraadmin/settings/3d-view", label: "3D view", icon: Box },
  { href: "/doraadmin/settings/paper-patterns", label: "Paper patterns", icon: Layers },
  { href: "/doraadmin/settings/watermark", label: "Watermark", icon: Stamp },
  { href: "/doraadmin/settings/notifications", label: "Notifications", icon: Bell },
  { href: "/doraadmin/settings/system", label: "System status", icon: Server },
];

/** Settings sections: a vertical list on the left on wide screens, a scrollable row on narrow ones. */
export function SettingsTabs() {
  const path = usePathname().replace(/\/$/, "");
  return (
    <nav aria-label="Settings sections" className="flex gap-1 overflow-x-auto rounded-xl border bg-card p-1.5 shadow-xs md:flex-col md:overflow-visible">
      {TABS.map(({ href, label, icon: Icon }) => {
        const active = path === href;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm whitespace-nowrap transition-colors ${active ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"}`}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
