import Link from "next/link";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { PAGE_SIZES, pageWindow } from "@/lib/admin-paging";
import { PageSizeSelect } from "./page-size-select";

const box = "grid h-9 min-w-9 place-items-center rounded-lg px-2 text-sm tabular-nums transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";
const live = `${box} border border-transparent hover:border-border hover:bg-muted`;

/**
 * The bar under an admin list: which rows are shown, how many a page has (20, 50, 100) and the page numbers, ten side by side.
 * Every admin list uses this one. `link` gives the address of a page, with the filters of the list. Nothing when all rows fit on
 * the smallest page. `floating` = it lies over the rows while the list scrolls (the caller makes it stick): it gets a
 * shadow, and shows fewer numbers when it is narrow, so it stays one line high.
 */
export function Pagination({ page, size, total, noun, link, floating = false }: { page: number; size: number; total: number; /** What the rows are, in the plural. */ noun: string; link: (page: number) => string; floating?: boolean }) {
  if (total <= PAGE_SIZES[0]) return null;
  const pages = Math.max(1, Math.ceil(total / size));
  const { numbers, first, last } = pageWindow(page, pages);
  const from = (page - 1) * size + 1;
  /** Where there is no room: numbers that are not next to the open page, and the first and last page (the arrows go there too). */
  const far = floating ? "@max-[68rem]:hidden" : "max-sm:hidden";
  const ends = floating ? "@max-[52rem]:hidden" : "max-sm:hidden";
  const to = (p: number, text: React.ReactNode, label: string, extra = "") => (
    <Link href={link(p)} prefetch={false} aria-label={label} title={label} className={`${live} ${extra}`}>
      {text}
    </Link>
  );
  /** An arrow to another page; faint when that is the open one or there is no such page. */
  const arrow = (p: number, Icon: typeof ChevronLeft, label: string) =>
    p >= 1 && p <= pages && p !== page ? to(p, <Icon className="size-4" aria-hidden />, label) : <span className={`${box} text-muted-foreground/40`}><Icon className="size-4" aria-hidden /></span>;
  const gap = <span aria-hidden className={`px-0.5 text-sm text-muted-foreground ${ends}`}>…</span>;

  const bar = (
    <div className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl border bg-card px-3 py-2.5 shadow-xs ${floating ? "sm:shadow-[0_-4px_16px_-6px_rgba(0,0,0,0.2)]" : ""}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pl-1 text-sm text-muted-foreground">
        <p className="tabular-nums">
          <span className="font-medium text-foreground">{from}–{Math.min(total, page * size)}</span> of <span className="font-medium text-foreground">{total}</span> {noun}
        </p>
        <PageSizeSelect size={size} first={link(1)} />
      </div>
      {pages > 1 ? (
        <nav aria-label="Pages" className="flex flex-wrap items-center gap-1">
          {arrow(1, ChevronsLeft, "First page")}
          {arrow(page - 1, ChevronLeft, "Previous page")}
          {first === null ? null : <>{to(first, first, `Page ${first}`, ends)}{numbers[0]! > first + 1 ? gap : null}</>}
          {numbers.map((n) =>
            n === page ? (
              <span key={n} aria-current="page" className={`${box} bg-primary font-medium text-primary-foreground shadow-xs`}>
                <span className="sr-only">Page </span>{n}
              </span>
            ) : (
              // Phones have room for the numbers next to the open page only.
              <Link key={n} href={link(n)} prefetch={false} aria-label={`Page ${n}`} className={`${live} ${Math.abs(n - page) > 1 ? far : ""}`}>
                {n}
              </Link>
            ),
          )}
          {last === null ? null : <>{numbers.at(-1)! < last - 1 ? gap : null}{to(last, last, `Page ${last}`, ends)}</>}
          {arrow(page + 1, ChevronRight, "Next page")}
          {arrow(pages, ChevronsRight, "Last page")}
        </nav>
      ) : null}
    </div>
  );
  // Measured by its own width, not by the window: the sidebar of the admin can be open or not.
  return floating ? <div className="@container">{bar}</div> : bar;
}
