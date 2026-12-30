"use client";

import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { ChevronRight } from "lucide-react";
import { readCameFrom, type CameFrom } from "@/lib/came-from";
import { shortName } from "@/lib/template-name";

/** Kept per browser tab, so two tabs opened from different lists each find their own way back. */
const KEY = "came-from";

function keep(href: string) {
  try {
    sessionStorage.setItem(KEY, href);
  } catch {
    // blocked storage: the referrer still answers in a tab opened from a list
  }
}

function kept(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/**
 * Mounted once for the whole site: a click on one of the pages in `lib/came-from.ts` keeps its address as it is at that
 * moment, before the link opens. A click, not the page load, because lists change their address while you filter them.
 */
export function RememberCameFrom() {
  useEffect(() => {
    const onClick = () => {
      const here = readCameFrom(window.location.href, window.location.origin);
      if (here) keep(here.href);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);
  return null;
}

/**
 * The list this tab came from: the one kept in this tab, else (a link that opened a new tab, which starts with nothing
 * kept) the page that opened it. Links that open a dieline in a new tab must therefore not say "noreferrer".
 */
const read = () => (readCameFrom(kept()) ?? readCameFrom(document.referrer, window.location.origin))?.href ?? "";
const never = () => () => {};

/** Breadcrumb of the dieline page: back to the exact list (page, search and filters) it was opened from, then the first words of its title (all of it in the tooltip). */
export function CameFromCrumbs({ title, fallback, className = "" }: { title: string; fallback: CameFrom; className?: string }) {
  const href = useSyncExternalStore(never, read, () => "");
  // The referrer is lost after a visit to the design page, so the way back is kept in this tab too.
  useEffect(() => {
    if (href) keep(href);
  }, [href]);
  const from = readCameFrom(href) ?? fallback;
  const short = shortName(title);
  return (
    <nav aria-label="Breadcrumb" className={className}>
      <ol className="flex min-w-0 items-center gap-1">
        {/* Narrow windows have room for the way back only. */}
        <li className="flex min-w-0 items-center gap-1 md:shrink-0">
          <Link href={from.href} title={`Back to ${from.label}${from.page ? `, page ${from.page}` : ""}`} className="truncate rounded-md px-1.5 py-1 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
            {from.label}
          </Link>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground max-md:hidden" aria-hidden />
        </li>
        <li className="min-w-0 max-md:hidden" aria-current="page">
          <h1 className="truncate text-sm font-semibold xl:text-base" {...(short === title ? {} : { title, "aria-label": title })}>{short}</h1>
        </li>
      </ol>
    </nav>
  );
}
