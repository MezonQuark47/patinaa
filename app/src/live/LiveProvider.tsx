"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import type { LiveRow } from "@/chain/live";

type Status = "connecting" | "live" | "paused" | "down";
type Listener = (row: LiveRow) => void;
type Live = { status: Status; subscribe: (fn: Listener) => () => void };

const LiveContext = createContext<Live | null>(null);

/** How often a tab looks for new market events while it is in view, and while it is behind others. */
const SHOWN_EVERY_MS = 20_000;
const HIDDEN_EVERY_MS = 60_000;
/** A tab stops looking after this long untouched in view, or this long out of view, until someone comes back. */
const IDLE_SHOWN_MS = 30 * 60_000;
const IDLE_HIDDEN_MS = 10 * 60_000;

/**
 * One feed per tab, shared by everything that wants market events. The tab asks
 * the server for the newest events now and then and hands out the ones it has
 * not seen. A tab left open and forgotten stops asking.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
  const listeners = useRef(new Set<Listener>());
  const [status, setStatus] = useState<Status>("connecting");

  useEffect(() => {
    const seen = new Set<string>();
    let primed = false;
    let busy = false;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastLook = 0;
    let lastTouch = Date.now();
    let hiddenSince = document.visibilityState === "visible" ? 0 : Date.now();

    const shown = () => document.visibilityState === "visible";
    const awake = () => (shown() ? Date.now() - lastTouch < IDLE_SHOWN_MS : Date.now() - hiddenSince < IDLE_HIDDEN_MS);
    const every = () => (shown() ? SHOWN_EVERY_MS : HIDDEN_EVERY_MS);
    const later = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(look, ms);
    };

    async function look() {
      timer = null;
      if (closed || busy) return;
      if (!awake()) {
        // Whatever happens while nobody is here is not news when they return.
        primed = false;
        setStatus("paused");
        return;
      }
      busy = true;
      lastLook = Date.now();
      try {
        const res = await fetch("/api/live");
        if (!res.ok) throw new Error(`live ${res.status}`);
        const { rows } = (await res.json()) as { rows: LiveRow[] };
        // The server lists newest first; hand them out in the order they happened.
        const fresh = rows.filter((r) => !seen.has(r.id)).reverse();
        for (const r of rows) seen.add(r.id);
        if (seen.size > 400) for (const id of [...seen].slice(0, seen.size - 200)) seen.delete(id);
        // The first answer is what the page already shows.
        if (primed) for (const row of fresh) for (const fn of listeners.current) fn(row);
        primed = true;
        setStatus("live");
      } catch {
        setStatus("down");
      } finally {
        busy = false;
      }
      if (!closed) later(every());
    }

    const touch = () => {
      lastTouch = Date.now();
      if (!timer && !busy) later(Math.max(0, every() - (Date.now() - lastLook)));
    };
    const onVisibility = () => {
      hiddenSince = shown() ? 0 : Date.now();
      if (shown()) touch();
    };

    const events = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    look();

    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, touch);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const subscribe = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => {
      listeners.current.delete(fn);
    };
  }, []);

  return <LiveContext.Provider value={{ status, subscribe }}>{children}</LiveContext.Provider>;
}

export function useLiveStatus(): Status {
  return useContext(LiveContext)?.status ?? "down";
}

/** Calls the latest `fn` for every market event, without resubscribing when it changes. */
export function useLive(fn: Listener) {
  const live = useContext(LiveContext);
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => live?.subscribe((row) => latest.current(row)), [live]);
}
