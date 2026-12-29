import { Suspense, type ReactNode } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getOwner } from "@/server/portal";
import { getSiteIdentity } from "@/server/site-identity";
import { getCustomer } from "@/server/customer-auth";
import { PortalHeader } from "@/components/portal/portal-header";
import { CartProvider } from "@/components/portal/cart";

/**
 * Shell of a Client's public portal (shared template pages, cart, customer orders). It has nothing of the Client's own
 * dashboard: customers sign in with their mobile number and cannot reach Client pages from here.
 */
async function Shell({ params, children }: { params: Promise<{ userHash: string }>; children: ReactNode }) {
  const { userHash } = await params;
  const owner = await getOwner(userHash);
  if (!owner) notFound();
  const customer = await getCustomer();
  return (
    <CartProvider id={owner.cartId}>
      <PortalHeader userHash={owner.userHash} title={owner.title} logoUrl={owner.logoUrl} phone={customer?.phone ?? null} homeScope={null} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      <footer className="border-t border-dashed border-[color-mix(in_oklab,var(--crease)_45%,transparent)] py-5 text-center text-xs text-muted-foreground">
        <span className="font-display text-sm font-semibold text-foreground">{owner.title}</span>
        <span className="mx-2 font-mono">·</span>
        <span className="font-mono">packaging templates</span>
      </footer>
    </CartProvider>
  );
}

/** The tab shows the Client's business name and logo alone (no site name or icon). Falls back to the site's own title when the address is wrong. */
export async function generateMetadata({ params }: { params: Promise<{ userHash: string }> }): Promise<Metadata> {
  const { userHash } = await params;
  const owner = await getOwner(userHash);
  if (!owner) return { title: (await getSiteIdentity()).title, robots: { index: false, follow: false } };
  // Link previews (a shared link posted in a chat) show the Client's name and logo, not the site's.
  const description = `Packaging templates from ${owner.title}. Pick a box, set the quantity and send your order.`;
  return {
    title: { absolute: owner.title },
    description,
    robots: { index: false, follow: false },
    openGraph: { type: "website", siteName: owner.title, title: owner.title, description, ...(owner.logoUrl ? { images: [{ url: owner.logoUrl, alt: owner.title }] } : {}) },
    twitter: { card: owner.logoUrl ? "summary" : "summary_large_image", title: owner.title, description, ...(owner.logoUrl ? { images: [owner.logoUrl] } : {}) },
    // The tab icon is the Client's own logo too (the site's icon shows when they have none).
    ...(owner.logoUrl ? { icons: { icon: owner.logoUrl, shortcut: owner.logoUrl, apple: owner.logoUrl } } : {}),
  };
}

export default function PortalLayout({ children, params }: { children: ReactNode; params: Promise<{ userHash: string }> }) {
  return (
    <div className="studio flex min-h-screen flex-col bg-background">
      <Suspense fallback={<div className="h-14 border-b" />}>
        <Shell params={params}>{children}</Shell>
      </Suspense>
    </div>
  );
}
