"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { CartButton, CartDrawer } from "@/components/cart/CartDrawer";
import { Bell } from "@/live/Bell";
import { Search } from "./Search";
import { WalletControl } from "./WalletControl";
import s from "./Masthead.module.css";

const NAV = [
  { href: "/market", label: "Explore" },
  { href: "/collections", label: "Collections" },
  { href: "/drops", label: "Drops" },
  { href: "/exhibitions", label: "Exhibitions" },
  { href: "/activity", label: "Activity" },
  { href: "/studio", label: "Create" },
];

/** A cut stone seen from above: the mark the landing page's glass is built around. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden>
      <path d="M16 2 29 12 16 30 3 12Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M3 12h26M9.5 12 16 2l6.5 10L16 30 9.5 12Z" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" opacity="0.55" />
    </svg>
  );
}

export function Masthead() {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const home = pathname === "/";

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <>
      <header className={s.bar} data-home={home} data-scrolled={scrolled}>
        <Link href="/" className={s.brand} aria-label="Patinaa home">
          <Mark />
          <span className={s.word}>Patinaa</span>
        </Link>

        <Search />

        <nav className={s.nav}>
          {NAV.map((item) => (
            <Link key={item.href} href={item.href} className={s.link} data-active={pathname.startsWith(item.href)}>
              {item.label}
            </Link>
          ))}
        </nav>

        <div className={s.end}>
          <Bell />
          <CartButton />
          <WalletControl />
        </div>
      </header>
      <CartDrawer />
    </>
  );
}
