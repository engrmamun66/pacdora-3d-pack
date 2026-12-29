"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Pencil, Search } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ProductImages } from "./product-images";
import type { TemplateCards } from "@/lib/site-content";
import type { PublicCategory, PublicTemplate } from "@/server/templates-public";

/**
 * The template list: a menu bar with the categories (and how many templates each has) and the search, which stays under the
 * site header while the page scrolls, and a grid of dieline pictures with the name underneath. `children` goes above the grid.
 * The search and the category are in the address (`?q=&cat=`), so a reload, a shared link and the breadcrumb of a dieline
 * page (lib/came-from.ts) show the same list. Needs a Suspense boundary (it reads the address).
 * `cards`: how many in a row and how each one looks (Admin > Settings > Templates page).
 * `canEdit` tells whether a super admin is looking: every card then has a link to the template's edit page.
 */
export function TemplateLibrary({ items, categories, cards, canEdit, children }: { items: PublicTemplate[]; categories: PublicCategory[]; cards: TemplateCards; canEdit: Promise<boolean>; children?: ReactNode }) {
  const address = useSearchParams();
  const [q, setQ] = useState(address.get("q") ?? "");
  const [asked, setCat] = useState(address.get("cat"));
  // A category that is gone or empty (an old link) filters nothing.
  const cat = categories.some((c) => c.key === asked) ? asked : null;
  const written = useRef(address.toString());
  // The address was changed by a link (such as "Templates" in the site header), not by the filters below: follow it.
  useEffect(() => {
    const now = new URLSearchParams(window.location.search);
    if (now.toString() === written.current) return;
    written.current = now.toString();
    setQ(now.get("q") ?? "");
    setCat(now.get("cat"));
  }, [address]);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const set = (k: string, v: string) => (v ? p.set(k, v) : p.delete(k));
    set("q", q.trim());
    set("cat", cat ?? "");
    written.current = p.toString();
    if (written.current !== new URLSearchParams(window.location.search).toString()) window.history.replaceState(null, "", written.current ? `?${written.current}` : window.location.pathname);
  }, [q, cat]);
  const uses = categories.filter((c) => c.kind === "use");
  const models = categories.filter((c) => c.kind === "model");

  const filtered = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((t) => {
      if (cat && !t.categoryKeys.includes(cat)) return false;
      const hay = `${t.name} ${t.description}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [items, q, cat]);

  const bar = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  // The bar stops right under the site header, whose height changes with the announcement line above the menu.
  useEffect(() => {
    const header = document.querySelector<HTMLElement>("[data-site-header]");
    if (!header) return;
    const watch = new ResizeObserver(() => {
      if (bar.current) bar.current.style.top = `${header.offsetHeight}px`;
    });
    watch.observe(header, { box: "border-box" });
    return () => watch.disconnect();
  }, []);
  /** Someone who filters from the middle of the page sees the new list from its start. */
  const toStart = () => {
    if (!bar.current || !list.current) return;
    const hidden = list.current.getBoundingClientRect().top - bar.current.getBoundingClientRect().bottom;
    if (hidden < 0) window.scrollBy({ top: hidden, behavior: "instant" });
  };
  const pick = (key: string | null) => {
    setCat(key);
    toStart();
  };
  const search = (text: string) => {
    setQ(text);
    toStart();
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* On a phone the search has its own line and scrolls away: only the categories stay. */}
      <SearchBox value={q} onChange={search} className="sm:hidden" />
      <div ref={bar} className="sticky top-16 z-10 -mx-4 bg-background/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6">
        <div className="flex items-center gap-1.5 sm:gap-2">
          <nav aria-label="Template categories" className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
            <button type="button" onClick={() => pick(null)} aria-pressed={cat === null} className={barButton(cat === null)}>
              <span>All<span className="hidden sm:inline"> templates</span></span>
              <Count active={cat === null}>{items.length}</Count>
            </button>
            <CategoryMenu label="By uses" options={uses} value={cat} onPick={pick} />
            <CategoryMenu label="By models" options={models} value={cat} onPick={pick} />
          </nav>
          <SearchBox value={q} onChange={search} className="hidden w-64 shrink-0 sm:block lg:w-80" />
        </div>
      </div>

      {children}

      <div ref={list}>
        {filtered.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">No templates match.</p>
        ) : (
          <ul
            style={{ "--phone": cards.perRow.phone, "--tablet": cards.perRow.tablet, "--desktop": cards.perRow.desktop } as React.CSSProperties}
            className="grid grid-cols-[repeat(var(--phone),minmax(0,1fr))] gap-x-4 gap-y-8 sm:grid-cols-[repeat(var(--tablet),minmax(0,1fr))] sm:gap-x-6 lg:grid-cols-[repeat(var(--desktop),minmax(0,1fr))]"
          >
            {filtered.map((t) => <TemplateCard key={t.id} t={t} cards={cards} canEdit={canEdit} />)}
          </ul>
        )}
      </div>
    </div>
  );
}

/** Only a chosen category (its name can be long) gives way when the bar is narrow. */
const barButton = (active: boolean) =>
  `flex h-10 cursor-pointer items-center gap-2 rounded-xl px-3 text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-4 ${active ? "min-w-0 bg-foreground font-medium text-background" : "shrink-0 hover:bg-foreground/5 data-popup-open:bg-foreground/5"}`;

function Count({ active = false, children }: { active?: boolean; children: ReactNode }) {
  return <span className={`shrink-0 font-mono text-xs tabular-nums ${active ? "text-background/70" : "text-muted-foreground"}`}>{children}</span>;
}

/** One group of categories in the bar. When one of them is chosen, its name is on the button. */
function CategoryMenu({ label, options, value, onPick }: { label: string; options: PublicCategory[]; value: string | null; onPick: (key: string) => void }) {
  if (options.length === 0) return null;
  const chosen = options.find((c) => c.key === value);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger aria-label={chosen ? `${label}: ${chosen.name}` : label} className={barButton(Boolean(chosen))}>
        {chosen ? (
          <>
            <span className="truncate"><span className="hidden font-normal text-background/70 lg:inline">{label}: </span>{chosen.name}</span>
            <Count active>{chosen.count}</Count>
          </>
        ) : label}
        <ChevronDown aria-hidden className="size-4 shrink-0 opacity-60" />
      </DropdownMenuTrigger>
      <DropdownMenuContent sideOffset={8} className={`w-64 max-w-[calc(100vw-2rem)] rounded-xl p-2 ${options.length > 8 ? "sm:w-[30rem]" : ""}`}>
        <DropdownMenuRadioGroup value={value ?? ""} onValueChange={(key: string) => onPick(key)} className={options.length > 8 ? "grid sm:grid-cols-2 sm:gap-x-2" : undefined}>
          {options.map((c) => (
            <DropdownMenuRadioItem key={c.key} value={c.key} closeOnClick className="cursor-pointer gap-3 rounded-lg py-2 pl-3">
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              <Count>{c.count}</Count>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SearchBox({ value, onChange, className }: { value: string; onChange: (text: string) => void; className: string }) {
  return (
    <div className={`relative ${className}`}>
      <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input placeholder="Search templates" value={value} onChange={(e) => onChange(e.target.value)} className="h-10 rounded-xl bg-card pl-9" aria-label="Search templates" />
    </div>
  );
}

/** One template of the grid. With the mouse on the card its product images change by themselves (not while it is on the picture). */
function TemplateCard({ t, cards, canEdit }: { t: PublicTemplate; cards: TemplateCards; canEdit: Promise<boolean> }) {
  const [over, setOver] = useState(false);
  const href = `/template/dieline/${t.id}`;
  return (
    // The name is the link and its ::after covers the card, so the picture (with its own link and buttons) can sit on top of it.
    <li
      onPointerEnter={(e) => setOver(e.pointerType !== "touch")}
      onPointerLeave={() => setOver(false)}
      className="flap group @container flex h-full flex-col rounded-xl [--behind:var(--background)] transition-transform duration-200 hover:-translate-y-1 has-[>a:focus-visible]:ring-3 has-[>a:focus-visible]:ring-ring/50"
    >
      <span className="flap-corner" aria-hidden />
      <div className="relative flex aspect-[5/3] overflow-hidden rounded-xl bg-card">
        {/* Dieline (55%) beside the 3D pictures an admin saved (45%, on the side set in Admin > Settings): in a 5:3 card that part is 3:4, the shape of the pictures, so nothing is cut off. Without a picture the dieline fills the card. */}
        <div className={`flex items-center justify-center p-[4%] ${t.productImages.length ? "basis-[55%]" : "basis-full"}`}>
          {t.thumbnail ? (
            // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
            <img src={t.thumbnail} alt="" className="size-full object-contain transition-transform duration-300 group-hover:scale-[1.05]" />
          ) : null}
        </div>
        <ProductImages images={t.productImages} name={t.name} background={cards.imageBackground} playing={over} href={href} className={`basis-[45%] ${cards.imageSide === "left" ? "order-first" : ""}`} />
        {t.has3d ? <span className="pointer-events-none absolute top-2 left-2 z-20 rounded-full bg-[var(--ink,#16213a)] px-2 py-0.5 font-mono text-[11px] font-medium text-white">3D</span> : null}
        <Suspense fallback={null}>
          <EditLink t={t} canEdit={canEdit} />
        </Suspense>
      </div>
      <Link href={href} target="_blank" rel="noopener" className="font-display px-1 pt-2.5 pb-1 text-xs font-semibold tracking-tight outline-none after:absolute after:inset-0 @2xs:text-sm">{t.name}<span className="sr-only"> (opens in a new tab)</span></Link>
    </li>
  );
}

/** For a super admin only: the edit page of the template. It sits beside the corner that folds over on hover (never on a touch screen). */
function EditLink({ t, canEdit }: { t: PublicTemplate; canEdit: Promise<boolean> }) {
  if (!use(canEdit)) return null;
  return (
    <Link href={`/doraadmin/templates/${t.id}/edit`} target="_blank" rel="noopener" prefetch={false} aria-label={`Edit ${t.name} (opens in a new tab)`} title="Edit template" className="absolute top-2 right-8 z-20 grid size-7 pointer-coarse:right-2 place-items-center rounded-full bg-background/90 text-foreground shadow-sm outline-none transition-colors hover:bg-foreground hover:text-background focus-visible:ring-3 focus-visible:ring-ring/50">
      <Pencil className="size-3.5" aria-hidden />
    </Link>
  );
}
