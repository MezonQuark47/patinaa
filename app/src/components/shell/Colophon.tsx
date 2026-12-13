import Link from "next/link";

import { explorer, PROGRAM } from "@/chain/network";
import { CONTACT, mailto, SOURCE_URL } from "@/lib/contact";
import { short } from "@/lib/format";
import { Mark } from "./Masthead";
import s from "./Colophon.module.css";

const COLUMNS = [
  {
    title: "Marketplace",
    links: [
      { href: "/market", label: "Explore" },
      { href: "/collections", label: "Collections" },
      { href: "/exhibitions", label: "Exhibitions" },
      { href: "/market#auctions", label: "Live auctions" },
      { href: "/activity", label: "Activity" },
    ],
  },
  {
    title: "Create",
    links: [
      { href: "/studio/collection", label: "Create a collection" },
      { href: "/studio/mint", label: "Mint an item" },
      { href: "/verify", label: "Get verified" },
    ],
  },
];

function MailIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="3" y="5" width="18" height="14" rx="2.5" stroke="currentColor" strokeWidth="1.6" />
      <path d="m4 7 8 6 8-6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function XLogo() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
      <path
        fill="currentColor"
        d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z"
      />
    </svg>
  );
}

function GitHubLogo() {
  return (
    <svg width="17" height="17" viewBox="0 0 16 16" aria-hidden>
      <path
        fill="currentColor"
        d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
      />
    </svg>
  );
}

export function Colophon() {
  return (
    <footer className={s.foot}>
      <div className={s.top}>
        <div className={s.about}>
          <Link href="/" className={s.brand}>
            <Mark size={40} />
            <span>Patinaa</span>
          </Link>
          <p>
            A transparent NFT marketplace on Thru. Every listing, offer, bid and sale is an on-chain event, and every trade
            settles in a single transaction.
          </p>
        </div>
        {COLUMNS.map((col) => (
          <nav key={col.title} className={s.col}>
            <p className={s.k}>{col.title}</p>
            {col.links.map((l) => (
              <Link key={l.href} href={l.href}>
                {l.label}
              </Link>
            ))}
          </nav>
        ))}
        <div className={s.col}>
          <p className={s.k}>Network</p>
          <a href={explorer.address(PROGRAM.market)} target="_blank" rel="noreferrer">
            Market program <span className={s.mono}>{short(PROGRAM.market, 5, 4)}</span>
          </a>
          <a href="https://thru.org" target="_blank" rel="noreferrer">
            About Thru
          </a>
        </div>
        <div className={s.col}>
          <p className={s.k}>Support</p>
          <div className={s.socials}>
            <a href={mailto("Patinaa", "")} className={s.social} aria-label={`Email ${CONTACT.email}`} title={CONTACT.email}>
              <MailIcon />
            </a>
            <a href={CONTACT.xUrl} target="_blank" rel="noreferrer" className={s.social} aria-label={`@${CONTACT.x} on X`} title={`@${CONTACT.x} on X`}>
              <XLogo />
            </a>
            <a href={SOURCE_URL} target="_blank" rel="noreferrer" className={s.social} aria-label="Patinaa's source code on GitHub" title="Source code on GitHub">
              <GitHubLogo />
            </a>
          </div>
          <a href={mailto("Report a problem on Patinaa", "What happened, and where:\n")}>Report a problem</a>
        </div>
      </div>
      <div className={s.base}>
        <span>Running on Thru betanet. Test tokens have no real-world value.</span>
        <span>© {new Date().getFullYear()} Patinaa</span>
      </div>
    </footer>
  );
}
