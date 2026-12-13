"use client";

import Link from "next/link";

import { PIECES_PER_COLLECTION } from "@/chain/network";
import { PlateImage } from "@/components/plate/PlateImage";
import { useSession } from "@/wallet/useSession";
import { useMyCollections } from "./collections";
import { WalletGate } from "./Frame";
import { Cover } from "./Picker";
import s from "./Studio.module.css";
import c from "./create.module.css";

function ClockIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
      <circle cx="9" cy="9" r="6.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M9 5.25V9l2.5 1.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The two ways to make something on Patinaa, then what you have already made. */
export function StudioHome() {
  return (
    <WalletGate>
      <Home />
    </WalletGate>
  );
}

function Home() {
  const { address } = useSession();
  const { collections, loading } = useMyCollections(address);
  const has = collections.length > 0;

  return (
    <div className={c.home}>
      <div className={c.paths}>
        <article className={c.path}>
          <div className={c.pathArt} data-kind="collection" aria-hidden>
            {["create-a1", "create-a2", "create-a3", "create-a4"].map((seed) => (
              <PlateImage key={seed} seed={seed} size={200} alt="" />
            ))}
          </div>
          <div className={c.pathBody}>
            <h2>Create a collection</h2>
            <p>Mint pieces into your own wallet, and list them when you&apos;re ready.</p>
            <ul className={c.facts}>
              <li>One piece at a time, or up to 20 copies of one work</li>
              <li>Items show up right away</li>
              <li>Add more whenever you like, up to {PIECES_PER_COLLECTION} on betanet</li>
              <li>Your own image, a generated plate, or a link</li>
            </ul>
            {has ? (
              <Link href="/studio/mint" className={c.primary}>
                Mint an item
              </Link>
            ) : (
              <Link href="/studio/collection?next=mint" className={c.primary}>
                Get started
              </Link>
            )}
          </div>
        </article>

        <article className={c.path}>
          <div className={c.pathArt} data-kind="drop" aria-hidden>
            <PlateImage seed="create-drop" size={320} alt="" />
            <div className={c.clock}>
              <ClockIcon />
            </div>
          </div>
          <div className={c.pathBody}>
            <h2>Launch a drop</h2>
            <p>Let collectors mint from a drop page, on your schedule.</p>
            <ul className={c.facts}>
              <li>You set the price, the supply and when it opens</li>
              <li>An allowlist stage before the public sale, if you want one</li>
              <li>One edition, or a numbered series</li>
              <li>Collectors pay you directly as they mint</li>
            </ul>
            <Link href={has ? "/studio/drop" : "/studio/collection?next=drop"} className={c.secondary}>
              Set up a drop
            </Link>
          </div>
        </article>
      </div>

      {has ? (
        <section>
          <header className={c.listHead}>
            <h2>Your collections</h2>
            <Link href="/studio/collection" className={c.secondary}>
              New collection
            </Link>
          </header>
          <ul className={c.grid}>
            {collections.map((col) => (
              <li key={col.address} className={c.card}>
                <Link href={`/collection/${col.address}`} className={c.cardArt} aria-label={`Open ${col.label}`}>
                  <Cover collection={col} size={480} />
                </Link>
                <div className={c.cardBody}>
                  <b title={col.label}>{col.label}</b>
                  <small>
                    {col.nextId} minted
                    {col.inDrop ? (
                      <span className={c.tag} data-tone="live">
                        In a drop
                      </span>
                    ) : !col.hasProfile ? (
                      <span className={c.tag}>Not named yet</span>
                    ) : null}
                  </small>
                </div>
                <div className={c.cardActions}>
                  {col.inDrop ? <Link href={`/drop/${col.address}`}>View drop</Link> : <Link href={`/studio/mint?c=${col.address}`}>Mint</Link>}
                  {!col.inDrop && <Link href={`/studio/drop?c=${col.address}`}>Drop</Link>}
                  <Link href={`/studio/settings?c=${col.address}`}>Settings</Link>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        loading && <p className={s.muted}>Reading your collections…</p>
      )}
    </div>
  );
}
