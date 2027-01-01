import type { CSSProperties } from "react";
import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import "./globals.css";
import { site } from "@/config/site";
import { Toaster } from "@/components/ui/sonner";
import { ConfirmHost } from "@/components/ui/confirm-host";
import { InstantTip } from "@/components/ui/instant-tip";
import { RememberCameFrom } from "@/components/app/came-from";
import { getSiteIdentity } from "@/server/site-identity";
import { getSeoSettings } from "@/server/seo-settings";
import { getSceneBackdrops } from "@/server/scene-backdrop";
import { getSceneTools } from "@/server/scene-tools";
import { getPaperChoice } from "@/server/paper-patterns";
import { SceneToolsProvider } from "@/components/viewer3d/scene-tools-provider";
import { PaperPatternProvider } from "@/components/viewer3d/paper-pattern-provider";
import { env } from "@/server/env";
import { withSite } from "@/lib/seo-settings";
import { backdropVars } from "@/lib/scene-backdrop";

/** The font of the whole app, headings too. What it falls back to is in globals.css (--font-sans). */
const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

/**
 * Site-wide head data: the tab title and its pattern, the description, link previews, the robots switch and the ownership
 * codes come from Settings > SEO; the name and the icon from Settings > Site Identity. A page can set its own title
 * and description on top of this (see server/seo-meta.ts).
 */
export async function generateMetadata(): Promise<Metadata> {
  const [{ title, faviconUrl }, seo] = await Promise.all([getSiteIdentity(), getSeoSettings()]);
  const defaultTitle = withSite(seo.defaultTitle || "{site}", title);
  return {
    metadataBase: new URL(env.BETTER_AUTH_URL),
    title: { default: defaultTitle, template: withSite(seo.titleTemplate || "%s | {site}", title) },
    description: seo.description || site.tagline,
    applicationName: title,
    ...(seo.keywords.length ? { keywords: seo.keywords } : {}),
    alternates: { canonical: "./" },
    robots: seo.indexing ? { index: true, follow: true, googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 } } : { index: false, follow: false },
    openGraph: { type: "website", siteName: title, locale: "en_US", title: defaultTitle, description: seo.description || site.tagline, ...(seo.shareImage ? { images: [{ url: seo.shareImage, width: 1200, height: 630, alt: title }] } : {}) },
    twitter: { card: "summary_large_image", title: defaultTitle, description: seo.description || site.tagline, ...(seo.twitter ? { site: seo.twitter.startsWith("@") ? seo.twitter : `@${seo.twitter}` } : {}), ...(seo.shareImage ? { images: [seo.shareImage] } : {}) },
    ...(seo.googleVerification || seo.bingVerification ? { verification: { ...(seo.googleVerification ? { google: seo.googleVerification } : {}), ...(seo.bingVerification ? { other: { "msvalidate.01": seo.bingVerification } } : {}) } } : {}),
    ...(faviconUrl ? { icons: { icon: faviconUrl, shortcut: faviconUrl } } : {}),
  };
}

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const [backdrops, papers, tools] = await Promise.all([getSceneBackdrops(), getPaperChoice(), getSceneTools()]);
  return (
    <html
      lang="en"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
      // The light and the dark background of every 3D view (Settings > 3D view).
      style={backdropVars(backdrops) as CSSProperties}
    >
      <body className="min-h-full flex flex-col">
        {/* The paper of every 3D view (Settings > Paper patterns), its tools and its shadow (Settings > 3D view). */}
        <PaperPatternProvider choice={papers}>
          <SceneToolsProvider settings={tools}>{children}</SceneToolsProvider>
        </PaperPatternProvider>
        {/* All pop-up messages (success, error, info, warning) appear here. See lib/notify.ts. */}
        <Toaster position="bottom-center" richColors closeButton />
        <ConfirmHost />
        <InstantTip />
        <RememberCameFrom />
      </body>
    </html>
  );
}
