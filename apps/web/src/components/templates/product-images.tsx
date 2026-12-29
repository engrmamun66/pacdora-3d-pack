"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { luminance } from "@/lib/hero-settings";

/** How long each picture stays while they change by themselves. */
const STAY_MS = 1500;

const arrow = "absolute top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-full bg-background/90 text-foreground opacity-0 shadow-sm outline-none transition-opacity group-hover/images:opacity-100 hover:bg-background focus-visible:opacity-100 focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:opacity-100 @max-2xs:hidden"; // in a small card (a size container) they would cover the box: the dots are enough

/**
 * The product images of a template, one at a time, the main one first. With several there are dots and (with the mouse on the picture, always
 * on touch screens) arrows. A new one slides in and pushes the old one out. While `playing` they change by themselves, except with the mouse on the picture, so one can be picked in peace;
 * when it ends the main one is back. Only the main one is loaded until someone reaches for the others. Nothing at all without a picture.
 */
export function ProductImages({ images, name, background, className = "", playing = false, href, sameTab = false }: { images: readonly string[]; name: string; /** The colour behind the pictures, which are transparent. */ background: string; className?: string; playing?: boolean; /** Where a click on the picture leads (opens in a new tab), for a card whose own link lies under it. */ href?: string; /** The link opens in this tab. */ sameTab?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  /** The picture shown, the one it slides away (null = nothing moved yet) and the side it comes from: 1 = the right, so all move left. */
  const [pos, setPos] = useState<{ at: number; from: number | null; dir: 1 | -1 }>({ at: 0, from: null, dir: 1 });
  const slideTo = (to: number, dir: 1 | -1) => setPos((p) => (p.at === to ? p : { at: to, from: p.at, dir }));
  const [held, setHeld] = useState(false); // the mouse is on the picture
  const [loadAll, setLoadAll] = useState(false);
  const [wasPlaying, setWasPlaying] = useState(playing);
  if (playing !== wasPlaying) {
    setWasPlaying(playing);
    if (playing) setLoadAll(true);
    else slideTo(0, 1);
  }
  const count = images.length;
  const many = count > 1;
  const at = pos.at < count ? pos.at : 0;

  const running = playing && !held && many;
  useEffect(() => {
    if (!running || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const next = (at + 1) % count;
    const timer = window.setInterval(() => {
      // A picture that is still on its way is waited for: never slide in an empty box.
      if (box.current?.querySelectorAll("img")[next]?.complete) setPos({ at: next, from: at, dir: 1 });
    }, STAY_MS);
    return () => window.clearInterval(timer);
  }, [running, at, count]);

  if (count === 0) return null;
  const show = (i: number, dir: 1 | -1) => {
    setLoadAll(true);
    slideTo((i + count) % count, dir);
  };
  return (
    <div
      ref={box}
      role={many ? "group" : undefined}
      aria-label={many ? `Pictures of ${name}` : undefined}
      onPointerEnter={(e) => {
        setLoadAll(true);
        if (e.pointerType !== "touch") setHeld(true);
      }}
      onPointerLeave={() => setHeld(false)}
      style={{ "--slide": pos.dir, backgroundColor: background } as React.CSSProperties}
      className={`group/images relative z-10 overflow-hidden ${className}`}
    >
      {images.map((src, i) =>
        i === at || loadAll ? (
          // eslint-disable-next-line @next/next/no-img-element -- stored PNG, served by our own route
          <img key={src} src={src} alt={many ? `${name}, folded, picture ${i + 1} of ${count}` : `${name}, folded`} aria-hidden={i !== at} loading={i === 0 ? "lazy" : "eager"} className={`absolute inset-0 size-full object-contain ${i === at ? (pos.from === null ? "" : "slide-in") : i === pos.from ? "slide-out" : "invisible"}`} />
        ) : null,
      )}
      {href ? <Link href={href} {...(sameTab ? {} : { target: "_blank", rel: "noopener" })} tabIndex={-1} aria-hidden className="absolute inset-0" /> : null}
      {many ? (
        <>
          <button type="button" aria-label="Previous picture" onClick={() => show(at - 1, -1)} className={`${arrow} left-1.5`}><ChevronLeft className="size-4" aria-hidden /></button>
          <button type="button" aria-label="Next picture" onClick={() => show(at + 1, 1)} className={`${arrow} right-1.5`}><ChevronRight className="size-4" aria-hidden /></button>
          <span className={`absolute inset-x-1 bottom-0.5 flex justify-center ${luminance(background) < 0.4 ? "text-white" : "text-foreground"}`}>
            {images.map((src, i) => (
              // The dot is small, the button around it is easy to hit.
              <button key={src} type="button" aria-label={`Picture ${i + 1} of ${count}`} aria-current={i === at} onClick={() => show(i, i < at ? -1 : 1)} className="group/dot grid h-6 max-w-5 min-w-0 flex-1 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span aria-hidden className={`size-2 rounded-full bg-current transition-opacity ${i === at ? "" : "opacity-30 group-hover/dot:opacity-60"}`} />
              </button>
            ))}
          </span>
        </>
      ) : null}
    </div>
  );
}
