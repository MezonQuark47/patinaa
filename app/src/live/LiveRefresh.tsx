"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

import type { LiveRow } from "@/chain/live";
import { useLive } from "./LiveProvider";

/** A page re-renders on the server at most this often, however busy the market is. */
const GAP_MS = 60_000;
/** The server's short caches have let go of what an event changed by then. */
const SETTLE_MS = 8_000;

/**
 * Re-renders the server page when a market event touches what it shows. Events
 * that land close together share one refresh, and a page out of view waits
 * until someone looks at it again.
 */
export function LiveRefresh({ nft, mint, kinds }: { nft?: string; mint?: string; kinds?: LiveRow["kind"][] }) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waiting = useRef(false);
  const last = useRef(0);

  // A page about one piece or collection drops the server's copy of it first, so the re-render reads it fresh.
  const refresh = () => {
    last.current = Date.now();
    if (!nft && !mint) {
      router.refresh();
      return;
    }
    fetch("/api/refresh", { method: "POST", body: JSON.stringify({ nft, mint }) })
      .catch(() => undefined)
      .finally(() => router.refresh());
  };
  const latest = useRef(refresh);
  useEffect(() => {
    latest.current = refresh;
  });

  useEffect(() => {
    last.current = Date.now();
    const onVisibility = () => {
      if (!waiting.current || document.visibilityState !== "visible") return;
      waiting.current = false;
      latest.current();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useLive((row) => {
    if (nft && row.nft !== nft) return;
    if (mint && row.piece?.mint !== mint) return;
    if (kinds && !kinds.includes(row.kind)) return;
    if (timer.current || waiting.current) return;
    timer.current = setTimeout(
      () => {
        timer.current = null;
        if (document.visibilityState !== "visible") {
          waiting.current = true;
          return;
        }
        latest.current();
      },
      Math.max(SETTLE_MS, GAP_MS - (Date.now() - last.current)),
    );
  });

  return null;
}
