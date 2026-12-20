"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Ago } from "@/components/shell/Ago";
import { useHoldings } from "@/wallet/useHoldings";
import { useSession } from "@/wallet/useSession";
import { useFollowed } from "@/wallet/useFollowed";
import { useWatchlist } from "@/wallet/useWatchlist";
import { useLive, useLiveStatus } from "./LiveProvider";
import { addNotice, markSeen, readNotices, readSeen, subscribeNotices } from "./noticeStore";
import { noticeFor, stakesOf, touches, type Notice } from "./notices";
import s from "./Bell.module.css";

const NONE: Notice[] = [];
type Alerts = NotificationPermission | "unsupported";

const alertsNow = (): Alerts => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);

/**
 * Notices for the connected wallet: sales, bids and offers on its pieces, being
 * outbid, and news on watched pieces. They arrive while a Patinaa tab is open.
 */
export function Bell() {
  const router = useRouter();
  const { address } = useSession();
  const { data: holdings, reload } = useHoldings(address);
  const { list: watchlist } = useWatchlist();
  const { list: followed } = useFollowed();
  const status = useLiveStatus();

  const notices = useSyncExternalStore(subscribeNotices, () => (address ? readNotices(address) : NONE), () => NONE);
  const seenAt = useSyncExternalStore(subscribeNotices, () => (address ? readSeen(address) : 0), () => 0);

  const [open, setOpen] = useState(false);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [toasts, setToasts] = useState<Notice[]>([]);
  const refetch = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(
    () => () => {
      if (refetch.current) clearTimeout(refetch.current);
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (panel.current && !panel.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  useLive((row) => {
    if (!address) return;
    // Judge the event against what the wallet held before it, then catch up.
    const stakes = stakesOf(address, holdings);
    const notice = noticeFor(row, address, stakes, new Set(watchlist), followed);
    if (touches(row, address, stakes)) {
      if (refetch.current) clearTimeout(refetch.current);
      refetch.current = setTimeout(reload, 1_200);
    }
    if (!notice) return;

    addNotice(address, notice);
    if (document.visibilityState === "visible") {
      setToasts((t) => [notice, ...t].slice(0, 3));
      setTimeout(() => setToasts((t) => t.filter((n) => n.id !== notice.id)), 7_000);
    } else if (alertsNow() === "granted") {
      const desktop = new Notification(notice.title, { body: notice.body, tag: notice.id, icon: "/favicon.ico" });
      desktop.onclick = () => {
        window.focus();
        router.push(`/item/${notice.nft}`);
        desktop.close();
      };
    }
  });

  if (!address) return null;

  const unread = notices.filter((n) => n.at > seenAt).length;
  const toggle = () => {
    setAlerts(alertsNow());
    if (!open) markSeen(address);
    setOpen((v) => !v);
  };
  const enableAlerts = async () => {
    if (typeof Notification === "undefined") return;
    setAlerts(await Notification.requestPermission());
  };

  return (
    <div className={s.wrap} ref={panel}>
      <button
        className={s.bell}
        onClick={toggle}
        aria-expanded={open}
        aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
        data-unread={unread > 0}
      >
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden>
          <path d="M10 2.5c-3 0-5 2.2-5 5.2v3.1L3.4 13.6h13.2L15 10.8V7.7c0-3-2-5.2-5-5.2Z" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8 15.6a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.3" />
        </svg>
        {unread > 0 && <span className={s.count}>{unread > 9 ? "9+" : unread}</span>}
      </button>

      {open && (
        <div className={s.panel} role="dialog" aria-label="Notifications">
          <header className={s.head}>
            <span className={s.title}>Notifications</span>
            <span className={s.status} data-status={status}>
              {status === "live" ? "Live" : status === "connecting" ? "Connecting" : status === "paused" ? "Paused" : "Reconnecting"}
            </span>
          </header>

          {notices.length ? (
            <ol className={s.list}>
              {notices.map((n) => (
                <li key={n.id} data-unread={n.at > seenAt} data-urgent={n.urgent}>
                  <Link href={`/item/${n.nft}`} onClick={() => setOpen(false)}>
                    <b>{n.title}</b>
                    <span>{n.body}</span>
                    <small>
                      <Ago at={n.at} />
                    </small>
                  </Link>
                </li>
              ))}
            </ol>
          ) : (
            <p className={s.empty}>
              No notifications yet. Sales, bids and offers on your items, updates on items in your watchlist, and price
              alerts for collections you follow show up here while Patinaa is open.
            </p>
          )}

          <footer className={s.foot}>
            {alerts === "granted" ? (
              <span>Desktop alerts are on for when this tab is in the background.</span>
            ) : alerts === "denied" ? (
              <span>Desktop alerts are blocked in this browser&rsquo;s site settings.</span>
            ) : alerts === "unsupported" ? (
              <span>This browser has no desktop alerts.</span>
            ) : (
              <button onClick={enableAlerts}>Turn on desktop notifications</button>
            )}
          </footer>
        </div>
      )}

      {toasts.length > 0 && (
        <div className={s.toasts} aria-live="polite">
          {toasts.map((n) => (
            <Link key={n.id} href={`/item/${n.nft}`} className={s.toast} data-urgent={n.urgent}>
              <b>{n.title}</b>
              <span>{n.body}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
