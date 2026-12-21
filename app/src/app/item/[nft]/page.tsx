import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { fromRaw } from "@/chain/amount";
import { explorer } from "@/chain/network";
import { getChainClock, getConfig, getPiece, getVault, type Mark } from "@/chain/server";
import { AuctionPanel, StartAuction } from "@/components/item/AuctionPanel";
import { GiftPanel } from "@/components/item/GiftPanel";
import { OffersPanel } from "@/components/item/OffersPanel";
import { PriceHistory } from "@/components/item/PriceHistory";
import { ShareBar } from "@/components/item/ShareBar";
import { Report } from "@/components/shell/Report";
import { Verified } from "@/components/shell/Verified";
import { TradePanel } from "@/components/item/TradePanel";
import { TraitGrid } from "@/components/item/TraitGrid";
import { Artwork } from "@/components/piece/Artwork";
import { PieceCard, pieceName } from "@/components/piece/PieceCard";
import { Ago } from "@/components/shell/Ago";
import { Avatar } from "@/components/shell/Avatar";
import { Colophon } from "@/components/shell/Colophon";
import { NameText } from "@/components/shell/NameText";
import { short, slot } from "@/lib/format";
import { isAddress } from "@/lib/limit";
import { LiveRefresh } from "@/live/LiveRefresh";
import s from "./item.module.css";

export const dynamic = "force-dynamic";

export async function generateMetadata(props: PageProps<"/item/[nft]">): Promise<Metadata> {
  const { nft } = await props.params;
  const detail = isAddress(nft) ? await getPiece(nft).catch(() => null) : null;
  return { title: detail ? pieceName(detail.piece) : "Item" };
}

const EVENT: Record<Mark["kind"], string> = {
  minted: "Mint",
  listed: "List",
  repriced: "Price change",
  withdrawn: "Delist",
  sold: "Sale",
  offered: "Offer",
  unoffered: "Offer cancelled",
  auctioned: "Auction",
  bid: "Bid",
  unsold: "Auction ended",
  moved: "Transfer",
  // About the whole collection, so never in one piece's history; listed to keep the names complete.
  collection_offered: "Collection offer",
  collection_unoffered: "Offer cancelled",
  drop_opened: "Drop opened",
  drop_closed: "Drop closed",
};

export default async function ItemPage(props: PageProps<"/item/[nft]">) {
  const { nft } = await props.params;
  if (!isAddress(nft)) notFound();

  const [detail, config, vault, clock] = await Promise.all([
    getPiece(nft),
    getConfig().catch(() => null),
    getVault().catch(() => null),
    getChainClock().catch(() => null),
  ]);
  if (!detail) notFound();

  const { piece, listing, collection, marks, rank, traits, related, offers, profile, auction, collectionOffers, edition, drop } = detail;
  const name = pieceName(piece);
  const open = listing?.open ?? false;
  const seller = auction?.seller ?? (open ? listing!.seller : null);
  const owner = seller ?? piece.owner;
  const pieceRef = { address: piece.address, mint: piece.mint, name };
  const bids = auction
    ? marks
        .filter((m) => m.kind === "bid" && BigInt(m.slot || "0") >= BigInt(auction.startSlot))
        .reverse()
        .map((m) => ({ signature: m.signature, actor: m.actor, price: m.price, at: m.at }))
    : [];
  const tradeListing = listing
    ? {
        open: listing.open,
        seller: listing.seller,
        payout: listing.payout,
        price: listing.price,
        currency: listing.currency,
        expirySlot: listing.expirySlot,
        expiresAt: listing.expiresAt,
        lapsed: listing.lapsed,
      }
    : null;
  const tradeConfig = config
    ? { feeBps: config.feeBps, treasury: config.treasury, treasuryUsd: config.treasuryUsd, usdMint: config.usdMint }
    : null;
  const royalty = profile ? { bps: profile.royaltyBps, creator: profile.creator, creatorUsd: profile.creatorUsd } : null;
  const lastSale = listing && BigInt(listing.sales) > 0n ? `${fromRaw(BigInt(listing.lastPrice), listing.lastCurrency)} ${listing.lastCurrency}` : null;
  const bestOffer = offers[0] ? `${fromRaw(BigInt(offers[0].price), offers[0].currency)} ${offers[0].currency}` : null;
  const collectionName = collection?.name ?? piece.meta.collection ?? "Untitled collection";

  return (
    <>
      <LiveRefresh nft={piece.address} />
      <main className={s.page}>
        <div className={s.item}>
          <div className={s.left}>
            <figure className={s.media}>
              <div className={s.mediaBar}>
                <span className={s.chain}>
                  <i aria-hidden /> Thru
                </span>
                <div className={s.mediaTools}>
                  <ShareBar address={piece.address} name={name} />
                  <Report kind="item" name={name} address={piece.address} />
                </div>
              </div>
              <div className={s.art}>
                <Artwork meta={piece.meta} address={piece.address} alt={name} size={1100} />
              </div>
            </figure>

            <section className={s.card}>
              <h2 className={s.h2}>Description</h2>
              {collection && (
                <p className={s.byline}>
                  By
                  <Link href={`/u/${collection.creator}`}>
                    <Avatar address={collection.creator} size={18} /> {short(collection.creator)}
                  </Link>
                </p>
              )}
              <p className={s.desc}>{piece.meta.description ?? "The creator hasn't added a description."}</p>
            </section>

            {traits.length > 0 && (
              <section className={s.card}>
                <h2 className={s.h2}>
                  Traits <span className={s.count}>{traits.length}</span>
                </h2>
                <TraitGrid traits={traits} collection={piece.mint} />
              </section>
            )}

            <section className={s.card}>
              <h2 className={s.h2}>Details</h2>
              <dl className={s.details}>
                <div>
                  <dt>Contract address</dt>
                  <dd>
                    <a href={explorer.address(piece.mint)} target="_blank" rel="noreferrer">
                      {short(piece.mint, 6, 4)} ↗
                    </a>
                  </dd>
                </div>
                <div>
                  <dt>Token ID</dt>
                  <dd>{piece.id}</dd>
                </div>
                <div>
                  <dt>Token account</dt>
                  <dd>
                    <a href={explorer.address(piece.address)} target="_blank" rel="noreferrer">
                      {short(piece.address, 6, 4)} ↗
                    </a>
                  </dd>
                </div>
                <div>
                  <dt>Token standard</dt>
                  <dd>Thru NFT</dd>
                </div>
                <div>
                  <dt>Chain</dt>
                  <dd>Thru (betanet)</dd>
                </div>
                <div>
                  <dt>Creator earnings</dt>
                  <dd>{profile?.royaltyBps ? `${profile.royaltyBps / 100}%` : "0%"}</dd>
                </div>
                <div>
                  <dt>Transfers</dt>
                  <dd>{piece.transferable ? "Allowed" : "Locked by the collection"}</dd>
                </div>
                <div>
                  <dt>Metadata</dt>
                  <dd className={s.uri} title={piece.uri || undefined}>
                    {piece.uri || "On chain"}
                  </dd>
                </div>
              </dl>
              {collection && drop && collection.authority === drop.address ? (
                <p className={s.fine}>
                  While its drop runs, this collection&apos;s mint key sits with the drop account, which can only mint new pieces on the drop&apos;s terms.
                </p>
              ) : collection && (
                <p className={s.fine}>
                  The collection authority ({short(collection.authority)}) can move, burn or update any item it minted, including
                  listed ones.
                </p>
              )}
            </section>
          </div>

          <div className={s.right}>
            <Link href={`/collection/${piece.mint}`} className={s.coll}>
              <span className={s.collName}>{collectionName}</span>
              {piece.verified && <Verified size={16} />}
            </Link>
            <h1 className={s.name}>
              <NameText text={name} />
            </h1>
            <div className={s.owner}>
              <span className={s.ownedBy}>
                {seller ? "Listed by" : "Owned by"}
                <Link href={`/u/${owner}`}>
                  <Avatar address={owner} size={20} /> {short(owner)}
                </Link>
              </span>
              {edition && (
                <span className={s.rank}>
                  Edition {edition.number} <small>{edition.of ? `of ${edition.of}` : "· open edition"}</small>
                </span>
              )}
              {rank && !edition && (
                <span className={s.rank}>
                  Rarity #{rank.position} <small>of {rank.of}</small>
                </span>
              )}
            </div>

            <dl className={s.facts}>
              <div>
                <dt>Last sale</dt>
                <dd>{lastSale ?? "—"}</dd>
              </div>
              <div>
                <dt>Best offer</dt>
                <dd>{bestOffer ?? "—"}</dd>
              </div>
              <div>
                <dt>Offers</dt>
                <dd>{offers.length}</dd>
              </div>
            </dl>

            {auction ? (
              <AuctionPanel piece={pieceRef} auction={auction} config={tradeConfig} royalty={royalty} vault={vault} history={bids} />
            ) : (
              <TradePanel
                piece={{ address: piece.address, mint: piece.mint, owner: piece.owner, transferable: piece.transferable, name, meta: piece.meta }}
                listing={tradeListing}
                config={tradeConfig}
                royalty={royalty}
                clock={clock}
                auctionForm={
                  tradeConfig && vault ? <StartAuction piece={pieceRef} config={tradeConfig} royalty={royalty} clock={clock} /> : undefined
                }
              />
            )}

            {drop && (
              <Link href={`/drop/${piece.mint}`} className={s.dropLink}>
                <span>
                  <b>{collectionName}</b> is {drop.phase === "upcoming" ? "opening a drop soon" : "minting now"}
                </span>
                <span>{drop.phase === "upcoming" ? "See the drop" : "Mint one"} →</span>
              </Link>
            )}

            <section className={s.card}>
              <h2 className={s.h2}>Price history</h2>
              <PriceHistory marks={marks} />
            </section>

            <section className={s.card}>
              <h2 className={s.h2}>
                Offers {offers.length > 0 && <span className={s.count}>{offers.length}</span>}
              </h2>
              {auction ? (
                <p className={s.muted}>Offers reopen when the auction ends. Existing offers stay in escrow until cancelled.</p>
              ) : (
                <OffersPanel
                  collectionOffers={collectionOffers}
                  piece={{ address: piece.address, mint: piece.mint, owner: piece.owner, name }}
                  listing={tradeListing}
                  offers={offers}
                  config={tradeConfig}
                  royalty={royalty}
                  vault={vault}
                  clock={clock}
                />
              )}
            </section>

            <GiftPanel piece={{ address: piece.address, mint: piece.mint, owner: piece.owner, transferable: piece.transferable, name }} />
          </div>
        </div>

        <section className={`${s.card} ${s.activity}`}>
          <h2 className={s.h2}>Item activity</h2>
          {marks.length ? (
            <div className={s.table} role="table">
              <div className={s.tr} role="row" data-head>
                <span>Event</span>
                <span>Price</span>
                <span>By</span>
                <span>Time</span>
              </div>
              {[...marks].reverse().map((m) => (
                <div key={`${m.signature}-${m.kind}`} className={s.tr} role="row" data-kind={m.kind}>
                  <span className={s.event}>{EVENT[m.kind]}</span>
                  <span className={s.amt}>{m.kind === "minted" && m.price === "0" ? "Free" : m.price && m.currency ? `${fromRaw(BigInt(m.price), m.currency)} ${m.currency}` : "—"}</span>
                  {m.actor ? (
                    <Link href={`/u/${m.actor}`} className={s.who}>
                      <Avatar address={m.actor} size={20} /> {short(m.actor)}
                    </Link>
                  ) : (
                    <span className={s.who}>—</span>
                  )}
                  <a className={s.when} href={explorer.tx(m.signature)} target="_blank" rel="noreferrer">
                    <Ago at={m.at} fallback={`slot ${slot(m.slot)}`} /> ↗
                  </a>
                </div>
              ))}
            </div>
          ) : (
            <p className={s.muted}>No activity yet.</p>
          )}
        </section>

        {related.length > 0 && (
          <section className={s.related}>
            <header className={s.relatedHead}>
              <h2 className={s.h2}>More from this collection</h2>
              <Link href={`/collection/${piece.mint}`} className={s.more}>
                View collection
              </Link>
            </header>
            <div className={s.relatedGrid}>
              {related.map((r) => (
                <PieceCard key={r.address} piece={r} price={r.listing?.price} currency={r.listing?.currency} seller={r.listing?.seller} rank={r.rank} />
              ))}
            </div>
          </section>
        )}
      </main>
      <Colophon />
    </>
  );
}
