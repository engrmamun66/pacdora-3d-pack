"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, use, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pencil, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ProductImages } from "./product-images";
import type { PublicCategory, PublicTemplate } from "@/server/templates-public";

/**
 * The template list: categories on the left (with how many templates each has), a grid of
 * dieline pictures on the right with the name underneath. `children` goes above the grid.
 * The search and the category are in the address (`?q=&cat=`), so a reload, a shared link and the breadcrumb of a dieline
 * page (lib/came-from.ts) show the same list. Needs a Suspense boundary (it reads the address).
 * `canEdit` tells whether a super admin is looking: every card then has a link to the template's edit page.
 */
export function TemplateLibrary({ items, categories, canEdit, children }: { items: PublicTemplate[]; categories: PublicCategory[]; canEdit: Promise<boolean>; children?: ReactNode }) {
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
  const modelActive = models.some((c) => c.key === cat);

  const filtered = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((t) => {
      if (cat && !t.categoryKeys.includes(cat)) return false;
      const hay = `${t.name} ${t.description}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [items, q, cat]);

  const pick = (key: string | null) => setCat(key);

  return (
    <div className="grid gap-8 md:grid-cols-[15rem_minmax(0,1fr)]">
      {/* Wide screens: category list that stays in view while the grid scrolls. */}
      <nav aria-label="Template categories" className="hidden md:block">
        <div className="sticky top-24 flex max-h-[calc(100vh-7rem)] flex-col gap-1 overflow-y-auto pr-2">
          <CategoryRow active={cat === null} label="All templates" count={items.length} onClick={() => pick(null)} />
          {uses.length ? <p className="mt-4 px-3 font-mono text-xs text-muted-foreground">By uses</p> : null}
          {uses.map((c) => <CategoryRow key={c.key} active={cat === c.key} label={c.name} count={c.count} onClick={() => pick(c.key)} />)}
          {models.length ? (
            <details open={modelActive} className="group mt-4">
              <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg px-3 py-2 font-mono text-xs text-muted-foreground hover:bg-muted [&::-webkit-details-marker]:hidden">
                By models
                <span aria-hidden className="text-base leading-none transition-transform group-open:rotate-180">⌄</span>
              </summary>
              <div className="mt-1 flex flex-col gap-1">
                {models.map((c) => <CategoryRow key={c.key} active={cat === c.key} label={c.name} count={c.count} onClick={() => pick(c.key)} />)}
              </div>
            </details>
          ) : null}
        </div>
      </nav>

      <div className="flex min-w-0 flex-col gap-5">
        {/* Small screens: the same categories as a row you can swipe. */}
        <div role="group" aria-label="Template categories" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:hidden">
          <Pill active={cat === null} onClick={() => pick(null)}>All ({items.length})</Pill>
          {[...uses, ...models].map((c) => <Pill key={c.key} active={cat === c.key} onClick={() => pick(c.key)}>{c.name} ({c.count})</Pill>)}
        </div>

        <div className="relative sm:max-w-sm">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="Search templates" value={q} onChange={(e) => setQ(e.target.value)} className="sheet h-11 rounded-xl pl-9" aria-label="Search templates" />
        </div>

        {children}

        {filtered.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">No templates match.</p>
        ) : (
          <ul className="grid gap-5 sm:grid-cols-2">
            {filtered.map((t) => <TemplateCard key={t.id} t={t} canEdit={canEdit} />)}
          </ul>
        )}
      </div>
    </div>
  );
}

/** One template of the grid. With the mouse on the card its product images change by themselves (not while it is on the picture). */
function TemplateCard({ t, canEdit }: { t: PublicTemplate; canEdit: Promise<boolean> }) {
  const [over, setOver] = useState(false);
  const href = `/template/dieline/${t.id}`;
  return (
    // The name is the link and its ::after covers the card, so the picture (with its own link and buttons) can sit on top of it.
    <li
      onPointerEnter={(e) => setOver(e.pointerType !== "touch")}
      onPointerLeave={() => setOver(false)}
      className="sheet marks-hover flap group flex h-full flex-col transition-transform duration-200 hover:-translate-y-1 has-[>a:focus-visible]:ring-3 has-[>a:focus-visible]:ring-ring/50"
    >
      <span className="flap-corner" aria-hidden />
      <div className="paper-grid-soft relative m-2 flex aspect-[5/3] overflow-hidden rounded-lg border">
        {/* Dieline on the left (55%), the 3D pictures an admin saved on the right (45%): in a 5:3 card that part is 3:4, the shape of the pictures, so nothing is cut off. Without a picture the dieline fills the card. */}
        <div className={`flex items-center justify-center p-4 ${t.productImages.length ? "basis-[55%]" : "basis-full"}`}>
          {t.thumbnail ? (
            // eslint-disable-next-line @next/next/no-img-element -- generated SVG data URL
            <img src={t.thumbnail} alt="" className="size-full object-contain transition-transform duration-300 group-hover:scale-[1.05]" />
          ) : null}
        </div>
        <ProductImages images={t.productImages} name={t.name} playing={over} href={href} className="basis-[45%]" />
        {t.has3d ? <span className="absolute top-2 left-2 rounded-full bg-[var(--ink,#16213a)] px-2 py-0.5 font-mono text-[11px] font-medium text-white">3D</span> : null}
        <Suspense fallback={null}>
          <EditLink t={t} canEdit={canEdit} />
        </Suspense>
      </div>
      <Link href={href} target="_blank" rel="noopener" className="font-display px-4 pt-1.5 pb-4 text-base font-semibold tracking-tight outline-none after:absolute after:inset-0">{t.name}<span className="sr-only"> (opens in a new tab)</span></Link>
    </li>
  );
}

/** For a super admin only: the edit page of the template. It sits beside the corner that folds over on hover. */
function EditLink({ t, canEdit }: { t: PublicTemplate; canEdit: Promise<boolean> }) {
  if (!use(canEdit)) return null;
  return (
    <Link href={`/doraadmin/templates/${t.id}/edit`} target="_blank" rel="noopener" prefetch={false} aria-label={`Edit ${t.name} (opens in a new tab)`} title="Edit template" className="absolute top-2 right-5 z-20 grid size-7 place-items-center rounded-full border bg-background/90 text-foreground shadow-sm outline-none transition-colors hover:bg-foreground hover:text-background focus-visible:ring-3 focus-visible:ring-ring/50">
      <Pencil className="size-3.5" aria-hidden />
    </Link>
  );
}

function CategoryRow({ active, label, count, onClick }: { active: boolean; label: string; count: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-sm transition-colors ${active ? "border-[var(--ink,currentColor)] bg-[var(--ink,transparent)] font-medium text-white" : "border-transparent hover:bg-muted"}`}
    >
      <span className="truncate">{label}</span>
      <span className={`shrink-0 font-mono text-xs tabular-nums ${active ? "text-white/70" : "text-muted-foreground"}`}>{count}</span>
    </button>
  );
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 rounded-full border px-3 py-1 text-xs ${active ? "border-foreground bg-foreground text-background" : "hover:bg-muted"}`}
    >
      {children}
    </button>
  );
}
