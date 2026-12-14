"use client";

import { PointerEvent as ReactPointerEvent, MouseEvent as ReactMouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Layers, Search } from "lucide-react";
import { ClientLogo } from "@/components/avatar";

// The moving parts of the Work board: the client picker, and dragging and
// Shift-selecting cards. Cards are marked data-task="<id>", columns data-col.

interface PickerClient { slug: string; name: string; logo?: string | null }

// Every client, with how many open tasks each has.
export function ClientPicker({ clients, counts, value, onChange }: {
  clients: PickerClient[]; counts: Map<string, number>; value: string; onChange: (slug: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const current = clients.find((c) => c.slug === value);
  const q = query.trim().toLowerCase();
  const shown = q ? clients.filter((c) => c.name.toLowerCase().includes(q)) : clients;
  const pick = (slug: string) => { onChange(slug); setOpen(false); button.current?.focus(); };

  // Arrow keys walk the list; Enter in the search box takes the first match.
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") { setOpen(false); button.current?.focus(); return; }
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) { e.preventDefault(); if (q && shown[0]) pick(shown[0].slug); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const stops = [...(ref.current?.querySelectorAll<HTMLElement>("[data-stop]") || [])];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    stops[Math.min(stops.length - 1, Math.max(0, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
  }

  const row = (slug: string, name: string, icon: React.ReactNode, count: number) => (
    <button key={slug || "all"} data-stop type="button" onClick={() => pick(slug)} aria-current={value === slug || undefined}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[15px] text-[#131B30] outline-none transition-colors duration-150 hover:bg-[#F3FAFB] focus-visible:bg-[#F3FAFB] ${value === slug ? "font-semibold" : ""}`}>
      {icon}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {value === slug && <Check size={15} className="shrink-0 text-[#0CA4C3]" />}
      <span className={`min-w-[24px] shrink-0 rounded-full px-1.5 py-0.5 text-center text-[12px] font-medium tabular-nums ${count ? "bg-[#0CA4C3]/10 text-[#0F6E84]" : "text-slate-400"}`}>{count}</span>
    </button>
  );

  return (
    <div ref={ref} className="relative" onKeyDown={open ? onKeyDown : undefined}>
      <button ref={button} type="button" onClick={() => { setQuery(""); setOpen(!open); }} aria-expanded={open} aria-label={`Client: ${current?.name || "All clients"}`}
        className="inline-flex min-w-[220px] items-center gap-2 rounded-lg border border-border bg-white px-3 py-2.5 text-left text-[15px] shadow-[0_1px_2px_rgba(7,61,143,0.06),0_3px_8px_rgba(7,61,143,0.05)] outline-none focus-visible:border-[#0CA4C3]/50 focus-visible:ring-2 focus-visible:ring-[#0CA4C3]/15">
        {current ? <ClientLogo logo={current.logo} name={current.name} size={20} /> : <Layers size={16} className="text-[#5F7A8A]" />}
        <span className="min-w-0 flex-1 truncate">{current?.name || "All clients"}</span>
        <ChevronDown size={16} className={`shrink-0 text-[#5F7A8A] transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-40 mt-2 w-[320px] max-w-[calc(100vw-2rem)] rounded-xl card-depth p-1.5 anim-pop" style={{ transformOrigin: "top left" }}>
          <label className="mb-1 flex items-center gap-2 border-b border-border/60 px-2.5 pb-2 pt-1.5">
            <Search size={15} className="shrink-0 text-[#5F7A8A]" />
            <input data-stop autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a client" aria-label="Find a client" className="w-full bg-transparent text-[15px] outline-none" />
          </label>
          <div className="max-h-[min(420px,55vh)] overflow-y-auto">
            {!q && row("", "All clients", <Layers size={20} className="shrink-0 p-0.5 text-[#5F7A8A]" />, [...counts.values()].reduce((a, b) => a + b, 0))}
            {shown.map((c) => row(c.slug, c.name, <ClientLogo logo={c.logo} name={c.name} size={20} />, counts.get(c.slug) || 0))}
            {shown.length === 0 && <p className="px-2.5 py-3 text-[14px] text-muted-foreground">No client matches that.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export interface CardDrag { id: number; ids: number[]; width: number }

const START_PX = 5; // how far the mouse travels before a press becomes a drag
const EDGE_PX = 90; // the page scrolls while dragging this close to its top or bottom

// Press and move a card to drag it (with the rest of the selection, if it's in
// it). Hold Shift and click cards, or sweep across them, to select several.
// Mouse and pen only: on touch screens a drag has to stay a scroll.
export function useBoardDrag<S extends string>({ selected, setSelected, onDrop }: {
  selected: Set<number>; setSelected: React.Dispatch<React.SetStateAction<Set<number>>>; onDrop: (ids: number[], to: S) => void;
}) {
  const [drag, setDrag] = useState<CardDrag | null>(null);
  const [over, setOver] = useState<S | null>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const pos = useRef({ x: 0, y: 0 });
  const swallowClick = useRef(false);
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => () => stop.current?.(), []);
  const place = () => { if (ghost.current) ghost.current.style.transform = `translate3d(${pos.current.x}px, ${pos.current.y}px, 0)`; };
  useLayoutEffect(() => { if (drag) place(); }, [drag]);

  const cardAt = (el: Element | null) => el?.closest<HTMLElement>("[data-task]") ?? null;

  function listen(onMove: (e: PointerEvent) => void, onEnd: (dropped: boolean) => void) {
    const end = (dropped: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
      stop.current = null;
      onEnd(dropped);
    };
    const move = (e: PointerEvent) => (e.buttons & 1 ? onMove(e) : end(false)); // released outside the window
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); end(false); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
    stop.current = cancel;
  }

  function onPointerDown(e: ReactPointerEvent) {
    swallowClick.current = false;
    if (e.button !== 0 || e.pointerType === "touch") return;
    const card = cardAt(e.target as Element);
    const id = Number(card?.dataset.task);

    if (e.shiftKey) {
      e.preventDefault(); // no text selection
      swallowClick.current = true;
      // The first card decides: sweeping from a selected card deselects.
      const add = !card || !selected.has(id);
      const mark = (n: number) => setSelected((s) => { if (s.has(n) === add) return s; const next = new Set(s); if (add) next.add(n); else next.delete(n); return next; });
      if (card) mark(id);
      listen((m) => { const c = cardAt(document.elementFromPoint(m.clientX, m.clientY)); if (c) mark(Number(c.dataset.task)); }, () => {});
      return;
    }
    if (!card) { setSelected(new Set()); return; }

    const from = { x: e.clientX, y: e.clientY };
    const at = { ...from };
    const box = card.getBoundingClientRect();
    const ids = selected.has(id) ? [...selected] : [id];
    let dragging = false;
    let target: S | null = null;
    let frame = 0;
    const look = () => {
      const col = [...document.querySelectorAll<HTMLElement>("[data-col]")].find((c) => {
        const r = c.getBoundingClientRect();
        return at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom;
      });
      target = (col?.dataset.col as S | undefined) ?? null;
      setOver(target);
    };
    const tick = () => {
      const speed = at.y < EDGE_PX ? at.y - EDGE_PX : at.y > window.innerHeight - EDGE_PX ? at.y - (window.innerHeight - EDGE_PX) : 0;
      if (speed) { window.scrollBy(0, Math.max(-18, Math.min(18, speed / 4))); look(); }
      frame = requestAnimationFrame(tick);
    };
    listen((m) => {
      at.x = m.clientX; at.y = m.clientY;
      if (!dragging) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < START_PX) return;
        dragging = true;
        swallowClick.current = true;
        if (!selected.has(id)) setSelected(new Set());
        document.body.style.cursor = "grabbing";
        setDrag({ id, ids, width: box.width });
        frame = requestAnimationFrame(tick);
      }
      pos.current = { x: box.left + at.x - from.x, y: box.top + at.y - from.y };
      place();
      look();
    }, (dropped) => {
      cancelAnimationFrame(frame);
      if (!dragging) return;
      document.body.style.cursor = "";
      setDrag(null);
      setOver(null);
      if (dropped && target) onDrop(ids, target);
    });
  }

  // The click that ends a drag or a Shift-select must not also open the task.
  function onClickCapture(e: ReactMouseEvent) {
    if (!swallowClick.current || e.detail === 0) return; // detail 0: pressed with the keyboard
    swallowClick.current = false;
    e.preventDefault();
    e.stopPropagation();
  }

  return { drag, over, ghost, boardProps: { onPointerDown, onClickCapture, onDragStart: (e: React.DragEvent) => e.preventDefault() } };
}
