"use client";

import { useState } from "react";

import { useWatchlist } from "@/wallet/useWatchlist";
import s from "./ShareBar.module.css";

export function ShareBar({ address, name }: { address: string; name: string }) {
  const { has, toggle } = useWatchlist();
  const [copied, setCopied] = useState(false);
  const watching = has(address);

  const copy = async () => {
    await navigator.clipboard?.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const text = encodeURIComponent(`${name}, on Patinaa`);
  const intent = `https://x.com/intent/post?text=${text}`;

  return (
    <div className={s.bar}>
      <button className={s.btn} data-on={watching} onClick={() => toggle(address)} aria-pressed={watching}>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M8 1.6l1.9 4 4.4.5-3.3 3 .9 4.3L8 11.2l-3.9 2.2.9-4.3-3.3-3 4.4-.5z" />
        </svg>
        {watching ? "Watching" : "Watch"}
      </button>
      <button className={s.btn} onClick={copy}>
        {copied ? "Link copied" : "Copy link"}
      </button>
      {/* A plain link opens X in a new tab; the page's own address is added as it opens. */}
      <a
        className={s.btn}
        href={intent}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => {
          e.currentTarget.href = `${intent}&url=${encodeURIComponent(window.location.href)}`;
        }}
      >
        Share on X
      </a>
    </div>
  );
}
