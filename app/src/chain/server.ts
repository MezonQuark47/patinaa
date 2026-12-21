import "server-only";

import { Filter, FilterParamValue, PageRequest, Transaction, isThruRateLimitError } from "@thru/sdk";
import { createThruClient } from "@thru/sdk/client";
import { revalidateTag, unstable_cache } from "next/cache";
import { decodeAddress, encodeAddress, encodeSignature } from "@thru/sdk/helpers";

import { platePath } from "@/lib/media";

import { COLLECTION_KINDS } from "./kinds";
import {
  AUCTION_SIZE,
  COLL_OFFER_SIZE,
  COLLECTION_SIZE,
  CONFIG_SIZE,
  DROP_SIZE,
  INFO_SIZE,
  LISTING_SIZE,
  LISTING_V2_SIZE,
  NFT_MINT_SIZE,
  NFT_SIZE,
  OFFER_SIZE,
  PROFILE_SIZE,
  decodeAuction,
  decodeCollection,
  decodeCollectionOffer,
  decodeInfo,
  decodeProfile,
  decodeConfig,
  decodeDrop,
  decodeListing,
  decodeNft,
  decodeNftMint,
  decodeOffer,
  decodeVault,
  dropUri,
  nextBid,
  type Auction,
  type CollectionInfo,
  type CollectionProfile,
  type Drop,
  type Listing,
  type WalletProfile,
  type MarketConfig,
} from "./accounts";
import {
  auctionAddress,
  collectionOfferAddress,
  collectionProfileAddress,
  dropAddress,
  infoAddress,
  listingAddress,
  marketConfigAddress,
  nftAddress,
  offerAddress,
  profileAddress,
  vaultAddress,
} from "./addresses";
import type { PieceMeta } from "./metadata";
import { resolveMeta } from "./resolve";
import { rarityScore, tally, traitsOf, type Trait, type TraitTable } from "./traits";
import { CURRENCY_BY_CODE, PIECES_PER_COLLECTION, PROGRAM, RPC_URL, type Currency } from "./network";

const thru = createThruClient({ baseUrl: RPC_URL, apiKey: process.env.THRU_API_KEY });

type Entry = { at: number; value: Promise<unknown>; settled: boolean; refreshing: boolean };

// Kept on globalThis so every route handler and page in the process shares one
// cache, and the live feed's invalidations reach whatever renders next.
const memo: Map<string, Entry> = ((globalThis as { __patinaMemo?: Map<string, Entry> }).__patinaMemo ??= new Map());

/** How long a value past its ttl may still be served while a fresh one loads behind it. */
const STALE_MS = 5 * 60_000;
const MEMO_LIMIT = 4_000;

function remember(key: string, value: Promise<unknown>): Entry {
  const entry: Entry = { at: Date.now(), value, settled: false, refreshing: false };
  value.then(
    () => (entry.settled = true),
    () => memo.get(key) === entry && memo.delete(key),
  );
  memo.delete(key);
  memo.set(key, entry);
  if (memo.size > MEMO_LIMIT) memo.delete(memo.keys().next().value!);
  return entry;
}

/**
 * The views that take many chain reads to build. On a host that runs many
 * short-lived server instances (Vercel), each would otherwise build them from
 * scratch, so they also go to Next's data cache, which every instance shares.
 * Single-account reads stay in memory: they are cheap, and there are many.
 */
const SHARED_KEY =
  /^(listings|market-history|history:|studio-mints|activity|offers|auctions|collections|collection-rows|search-index|collection-offers|drops|collection-detail:|collection:|drop:|detail:|holdings:)/;

// The data cache stores JSON, which has no bigint; tag them on the way in and back out.
const BIG = "\u0000big:";
const pack = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === "bigint" ? BIG + v.toString() : v));
const unpack = <T,>(text: string): T => JSON.parse(text, (_, v) => (typeof v === "string" && v.startsWith(BIG) ? BigInt(v.slice(BIG.length)) : v));

/**
 * Shared copies live at least this long. A page's own revalidate drops to the
 * shortest of the caches it reads, so a few-second ttl here would rebuild the
 * busy pages every few seconds. A trader's own views are dropped by tag at once.
 */
const SHARED_MIN_S = 30;

function source<T>(key: string, ttlMs: number, load: () => Promise<T>): () => Promise<T> {
  // Scripts run outside Next, where there is no data cache to share.
  if (!process.env.NEXT_RUNTIME || !SHARED_KEY.test(key)) return load;
  const run = unstable_cache(async () => pack(await load()), ["patina", key], {
    tags: [key],
    revalidate: Math.max(SHARED_MIN_S, Math.ceil(ttlMs / 1000)),
  });
  return () => run().then((text) => unpack<T>(text));
}

/**
 * Within its ttl a value is served as is. After that, a value that loaded
 * fine is still answered straight away while one refresh runs behind it, so
 * a page never waits on the chain just because a timer ran out.
 */
function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const fetch = source(key, ttlMs, load);
  const hit = memo.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && age < ttlMs) return hit.value as Promise<T>;
  if (hit?.settled && age < STALE_MS) {
    if (!hit.refreshing) {
      hit.refreshing = true;
      fetch().then(
        (fresh) => memo.get(key) === hit && remember(key, Promise.resolve(fresh)),
        () => (hit.refreshing = false),
      );
    }
    return hit.value as Promise<T>;
  }
  return remember(key, fetch()).value as Promise<T>;
}

/** Exposed for other server modules that build views of their own. */
export const remembered = cached;

/**
 * A rate-limited read is tried again a few times, briefly. The node can ask
 * for long waits, and honouring them inside a page render would hold the page
 * for minutes; a failed read instead falls back to the cached value or an
 * empty view, and the next request tries again.
 */
const RETRY_WAIT_MS = 1_500;
const RETRY_BUDGET_MS = 5_000;

/** A dropped connection or a node that is briefly unavailable; worth one more try, unlike a bad request. */
const passing = (err: unknown) => /fetch failed|ECONNRESET|socket hang up|\[unavailable\]|\[unknown\]/i.test(String(err));

async function retry<T>(fn: () => Promise<T>): Promise<T> {
  const started = Date.now();
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const limited = isThruRateLimitError(err);
      if ((!limited && !passing(err)) || i >= 3) throw err;
      const wait = Math.min(RETRY_WAIT_MS, limited ? (err.retryAfterSeconds ?? 0.5) * 1000 : 500) + i * 200;
      if (Date.now() - started + wait > RETRY_BUDGET_MS) throw err;
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

async function pool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/** Account reads in flight at once; the keyed endpoint takes this without throttling. */
const READS = 16;

type Raw = { owner: string | null; data: Uint8Array; balance: bigint };

async function raw(address: string): Promise<Raw | null> {
  try {
    const acc = await retry(() => thru.accounts.get(address));
    return { owner: acc.meta?.owner?.toThruFmt() ?? null, data: acc.data?.data ?? new Uint8Array(), balance: acc.meta?.balance ?? 0n };
  } catch (err) {
    if (/not.found/i.test(String(err))) return null;
    throw err;
  }
}

/** A market account, kept briefly so a list rebuild only re-reads what a trade touched. */
const account = (address: string) => cached(`raw:${address}`, 6_000, () => raw(address));

/** The kinds of market account there are only a handful of. */
const FEW = [LISTING_SIZE, COLLECTION_SIZE, OFFER_SIZE, COLL_OFFER_SIZE, DROP_SIZE];
/** The kinds Thru's test robot leaves behind by the tens of thousands. */
const MANY = [LISTING_V2_SIZE, AUCTION_SIZE];
/** A robot listing ends shut after three writes: listed, repriced, withdrawn. */
const ROBOT_LISTING_SEQ = 3n;
/** Accounts the node returns in one batch read, at most. */
const BATCH = 1_000;
/** How far behind the last walk's height the next one starts, so a write that landed while it ran is not missed. */
const OVERLAP_SLOTS = 200n;

/**
 * Every listing and auction account the server has seen, with the write count
 * it was last read at and whether it is worth reading again. A robot account
 * is read once, found shut, and passed over until it is written to again.
 */
type Seen = { seq: bigint; keep: boolean; auction: boolean };
type Ledger = { slot: bigint | null; seen: Map<string, Seen> };
const ledger: Ledger = ((globalThis as { __patinaLedger?: Ledger }).__patinaLedger ??= { slot: null, seen: new Map() });

type MarketAccounts = { few: Record<number, string[]>; listings: string[]; auctions: string[] };

/** Worth reading on every rebuild: an open listing or auction, a listing with sales, or one the robot did not leave. */
function worthKeeping(data: Uint8Array, seq: bigint) {
  if (data.length === AUCTION_SIZE) return Boolean(decodeAuction(data)?.open);
  const l = decodeListing(data);
  return Boolean(l && (l.open || l.sales > 0n || seq !== ROBOT_LISTING_SEQ));
}

/**
 * Whatever it is asked for, the node walks every account the market owns,
 * about a thousand to a page, and the robot has left tens of thousands of
 * listings, auctions and profiles behind. So one walk serves every view: it
 * finds the kinds there are few of, plus the listings and auctions written
 * since the last walk, which are then read a thousand at a time. A fresh
 * server reads all of them once; after that only what changed.
 */
function marketAccounts(): Promise<MarketAccounts> {
  return cached("market-index", 60_000, async () => {
    const height = await retry(() => thru.blocks.getBlockHeight());
    const kinds = (sizes: number[]) => sizes.map((size) => `account.meta.data_size == uint(${size})`).join(" || ");
    const filter = new Filter({
      expression: `account.meta.owner.value == params.owner_bytes && (${kinds(FEW)} || ((${kinds(MANY)}) && account.meta.last_updated_slot >= params.min_updated_slot))`,
      params: { owner_bytes: FilterParamValue.pubkey(PROGRAM.market), min_updated_slot: FilterParamValue.uint(ledger.slot ?? 0n) },
    });
    const few: Record<number, string[]> = Object.fromEntries(FEW.map((size) => [size, []]));
    const changed: { address: string; seq: bigint; auction: boolean }[] = [];
    let pageToken: string | undefined;
    let pages = 0;
    do {
      const res = await retry(() => thru.accounts.list({ filter, page: new PageRequest({ pageSize: 1000, pageToken }) }));
      for (const a of res.accounts) {
        const address = a.address.toThruFmt();
        const seq = a.meta?.seq ?? 0n;
        const size = Number(a.meta?.dataSize);
        if (few[size]) few[size].push(address);
        else if (ledger.seen.get(address)?.seq !== seq) changed.push({ address, seq, auction: size === AUCTION_SIZE });
      }
      pageToken = res.page?.nextPageToken || undefined;
    } while (pageToken && ++pages < 2_000);

    for (let i = 0; i < changed.length; i += BATCH) {
      const batch = changed.slice(i, i + BATCH);
      // The SDK has no helper for this call; view 4 asks for each account's data as well as its header.
      const res = (await retry(() =>
        thru.ctx.query.batchGetRawAccounts({ items: batch.map(({ address }) => ({ address: { value: decodeAddress(address) } })), view: 4 }, thru.ctx.callOptions),
      )) as { accounts: Record<string, { rawData?: Uint8Array }> };
      for (const { address, seq, auction } of batch) {
        const data = res.accounts[address]?.rawData;
        if (data) ledger.seen.set(address, { seq, auction, keep: worthKeeping(data, seq) });
      }
    }
    // Only a walk that got through moves the start of the next one on.
    ledger.slot = height.finalized > OVERLAP_SLOTS ? height.finalized - OVERLAP_SLOTS : 0n;

    const listings: string[] = [];
    const auctions: string[] = [];
    for (const [address, s] of ledger.seen) if (s.keep) (s.auction ? auctions : listings).push(address);
    return { few, listings, auctions };
  });
}

const fewOfSize = (size: number) => marketAccounts().then((m) => m.few[size] ?? []);

export type Piece = {
  address: string;
  mint: string;
  id: string;
  owner: string;
  uri: string;
  meta: PieceMeta;
  traits: Trait[];
  transferable: boolean;
  /** The piece's collection carries Patinaa's verified badge. */
  verified: boolean;
};

export type ListingView = Omit<Listing, "price" | "lastPrice" | "listedSlot" | "sales" | "expirySlot"> & {
  address: string;
  price: string;
  lastPrice: string;
  listedSlot: string;
  sales: string;
  piece: Piece;
  expirySlot: string;
  /** When the listing lapses, in ms; null for never. */
  expiresAt: number | null;
  /** Still open on chain but past its expiry: nobody can buy it until the seller relists. */
  lapsed: boolean;
};

async function loadPiece(address: string, known?: Raw | null): Promise<Piece | null> {
  const acc = known === undefined ? await raw(address) : known;
  if (!acc || acc.owner !== PROGRAM.nft || acc.data.length !== NFT_SIZE) return null;
  const nft = decodeNft(acc.data);
  if (!nft) return null;
  // The collection a card names is the one the piece is really in: its on-chain
  // profile, set by the mint authority, wins over whatever the piece's own
  // metadata claims, so a piece cannot dress itself up as another collection.
  const [resolved, profile, info] = await Promise.all([
    resolveMeta(nft.uri),
    getCollectionProfile(nft.mint).catch(() => null),
    getCollectionInfo(nft.mint).catch(() => null),
  ]);
  const named = profile?.name ? { ...resolved, collection: profile.name } : resolved;
  const meta = { ...named, plateSrc: platePath(named.plate ?? address) };
  return {
    address,
    mint: nft.mint,
    id: nft.id.toString(),
    owner: nft.owner,
    uri: nft.uri,
    meta,
    traits: traitsOf(meta, address),
    transferable: (nft.flags & 1n) !== 0n,
    verified: isVerified(info, profile),
  };
}

const piece = (address: string) => cached(`piece:${address}`, 5_000, () => loadPiece(address));

/** A piece by address, from the short-lived cache. */
export const pieceOf = piece;

/**
 * Thru keeps a test robot running on betanet that takes a fresh wallet through
 * every program it can find, every few seconds. Here it mints a one-off piece
 * whose whole metadata is an inline name, lists it, reprices it, pulls it, then
 * opens an auction and cancels it. None of that is trading, so the market and
 * the feeds leave it out.
 */
const ROBOT_URI = /^data:application\/json,\{"name":"Patina v\d+ Piece"\}$/;

/** Pieces found to be the robot's. A piece keeps its metadata, so they are not read again. */
const robotPieces: Set<string> = ((globalThis as { __patinaRobot?: Set<string> }).__patinaRobot ??= new Set());

/** A piece for the market's lists, or null when it is gone or the robot's. */
async function tradedPiece(nft: string): Promise<Piece | null> {
  if (robotPieces.has(nft)) return null;
  const p = await piece(nft);
  if (!p || !ROBOT_URI.test(p.uri)) return p;
  robotPieces.add(nft);
  if (robotPieces.size > 20_000) robotPieces.delete(robotPieces.values().next().value!);
  return null;
}

function viewOf(address: string, l: Listing, p: Piece, c: Clock | null = null, height: string | null = null): ListingView {
  return {
    ...l,
    address,
    price: l.price.toString(),
    lastPrice: l.lastPrice.toString(),
    listedSlot: l.listedSlot.toString(),
    sales: l.sales.toString(),
    piece: p,
    expirySlot: l.expirySlot.toString(),
    expiresAt: l.expirySlot ? timeOf(c, l.expirySlot) : null,
    lapsed: Boolean(l.expirySlot && height && BigInt(height) > l.expirySlot),
  };
}

export function getConfig(): Promise<MarketConfig | null> {
  return cached("config", 30_000, async () => {
    const acc = await raw(marketConfigAddress());
    return acc && acc.owner === PROGRAM.market && acc.data.length === CONFIG_SIZE ? decodeConfig(acc.data) : null;
  });
}

async function allListings(): Promise<ListingView[]> {
  return cached("listings", 6_000, async () => {
    // Listings from before 3.0 keep the shorter layout until they are relisted or repriced.
    const [{ few, listings: v2 }, c, height] = await Promise.all([marketAccounts(), clock(), getHeight()]);
    const rows = await pool([...(few[LISTING_SIZE] ?? []), ...v2], READS, async (address) => {
      const acc = await account(address);
      const l = acc && decodeListing(acc.data);
      if (!l) return null;
      const p = await tradedPiece(l.nft);
      // An open listing whose piece is gone (its collection's authority took it) cannot be bought.
      if (!p || (l.open && p.owner !== address)) return null;
      return viewOf(address, l, p, c, height);
    });
    return rows.filter((r): r is ListingView => r !== null);
  });
}

export async function getOpenListings(): Promise<ListingView[]> {
  const all = await allListings();
  return all.filter((l) => l.open && !l.lapsed).sort((a, b) => Number(BigInt(b.listedSlot) - BigInt(a.listedSlot)));
}

export async function getRecentSales(limit = 12): Promise<ListingView[]> {
  const all = await allListings();
  return all.filter((l) => BigInt(l.sales) > 0n).slice(0, limit);
}

export type Mark = {
  signature: string;
  slot: string;
  at: number | null;
  kind:
    | "minted"
    | "listed"
    | "repriced"
    | "withdrawn"
    | "sold"
    | "offered"
    | "unoffered"
    | "auctioned"
    | "bid"
    | "unsold"
    | "moved"
    | "collection_offered"
    | "collection_unoffered"
    | "drop_opened"
    | "drop_closed";
  actor: string | null;
  price: string | null;
  currency: Currency | null;
};

const EVENT_KIND: Record<number, Mark["kind"]> = {
  1: "listed",
  2: "repriced",
  3: "withdrawn",
  4: "sold",
  5: "offered",
  6: "unoffered",
  7: "auctioned",
  8: "bid",
  9: "unsold",
  12: "collection_offered",
  13: "collection_unoffered",
  15: "drop_opened",
  16: "minted",
  17: "drop_closed",
};

/** The piece that stands for an event in a list: the piece itself, or the first of the collection. */
export const coverOf = (kind: Mark["kind"], nft: string) => (COLLECTION_KINDS.has(kind) ? nftAddress(nft, 0n) : nft);

type MarketEvent = { kind: Mark["kind"]; currency: Currency | null; nft: string; actor: string; price: string };

export function decodeEvent(p: Uint8Array): MarketEvent | null {
  if (p.length !== 74 || !EVENT_KIND[p[0]]) return null;
  return {
    kind: EVENT_KIND[p[0]],
    currency: CURRENCY_BY_CODE[p[1]] ?? null,
    nft: encodeAddress(p.subarray(2, 34)),
    actor: encodeAddress(p.subarray(34, 66)),
    price: new DataView(p.buffer, p.byteOffset, p.byteLength).getBigUint64(66, true).toString(),
  };
}

type Clock = { slot: number; ms: number; msPerSlot: number };

/**
 * Blocks carry no production time, but every account remembers the timestamp
 * of the slot that last wrote it. The market config gives one fixed point,
 * the current height another; slots in between are interpolated.
 */
function clock(): Promise<Clock | null> {
  return cached("clock", 30_000, async () => {
    const [acc, height] = await Promise.all([
      retry(() => thru.accounts.get(marketConfigAddress())).catch(() => null),
      retry(() => thru.blocks.getBlockHeight()).catch(() => null),
    ]);
    const ctx = acc?.versionContext;
    if (!ctx?.slot || !ctx.blockTimestampNs || !height) return null;
    const slot = Number(ctx.slot);
    const ms = Number(ctx.blockTimestampNs / 1_000_000n);
    const now = Date.now();
    const span = Number(height.finalized) - slot;
    return { slot, ms, msPerSlot: span > 0 ? (now - ms) / span : 150 };
  });
}

const timeOf = (c: Clock | null, slot: string | bigint | undefined) =>
  c && slot !== undefined && slot !== "" ? Math.round(c.ms + (Number(slot) - c.slot) * c.msPerSlot) : null;

/**
 * An account's recent transactions in a single request. The SDK's own helper
 * throws away the bodies this call returns and fetches each one again.
 */
async function historyOf(address: string, pageSize = 30): Promise<Transaction[]> {
  try {
    const res = (await retry(() =>
      // The raw query does not pick up the client's API key by itself; without it these reads
      // fall under the anonymous per-IP limit and stall every page that needs a history.
      thru.ctx.query.listTransactionsForAccount({ account: { value: decodeAddress(address) }, page: { pageSize } }, thru.ctx.callOptions),
    )) as { transactions: Parameters<typeof Transaction.fromProto>[0][] };
    return res.transactions.map((proto) => Transaction.fromProto(proto));
  } catch {
    return [];
  }
}

const failed = (tx: Transaction) =>
  Boolean(tx.executionResult && (tx.executionResult.vmError !== 0 || tx.executionResult.userErrorCode !== 0n));

/** Market events name the piece, so its trading record comes from the event index; the piece's own history adds the cast and plain transfers. */
async function provenance(nft: string): Promise<Mark[]> {
  const [own, events, c] = await Promise.all([historyOf(nft), marketEvents().catch(() => [] as MarketRow[]), clock()]);
  const traded = events.filter((e) => e.nft === nft);
  const bySignature = new Set(traded.map((e) => e.signature));

  const marks: Mark[] = traded.map((e) => ({
    signature: e.signature,
    slot: e.slot,
    at: e.at,
    kind: e.kind,
    currency: e.currency,
    actor: e.actor,
    price: e.price,
  }));
  for (const tx of own) {
    const signature = tx.getSignature()?.toThruFmt() ?? "";
    if (failed(tx) || bySignature.has(signature)) continue;
    // A market call whose events fell outside the window still names the program; leave it out rather than guess.
    if (tx.program.toThruFmt() === PROGRAM.market) continue;
    marks.push({
      signature,
      slot: String(tx.slot ?? ""),
      at: timeOf(c, tx.slot),
      kind: "moved",
      actor: tx.feePayer.toThruFmt(),
      price: null,
      currency: null,
    });
  }
  marks.sort((a, b) => Number(BigInt(a.slot || "0") - BigInt(b.slot || "0")));
  if (marks.length && marks[0].kind === "moved") marks[0] = { ...marks[0], kind: "minted" };
  return marks;
}

export type TraitStat = Trait & { count: number; share: number; floor: Pair | null };

export type PieceDetail = {
  piece: Piece;
  listing: ListingView | null;
  collection: { address: string; authority: string; creator: string; supply: string; nextId: string; name: string | null } | null;
  marks: Mark[];
  rank: { position: number; of: number } | null;
  traits: TraitStat[];
  related: CollectionItem[];
  offers: OfferView[];
  profile: CollectionProfile | null;
  /** Set while the piece is up for auction, including after bidding ends and before anyone settles it. */
  auction: AuctionView | null;
  /** Open offers on any piece of this collection, best first. */
  collectionOffers: CollectionOfferView[];
  edition: CollectionItem["edition"];
  /** The collection's drop while it is still minting. */
  drop: DropView | null;
};

export function getPiece(address: string): Promise<PieceDetail | null> {
  return cached(`detail:${address}`, 4_000, async () => {
    const p = await loadPiece(address);
    if (!p) return null;
    const [listingAcc, auctionAcc, marks, coll, offers, c, height] = await Promise.all([
      raw(listingAddress(address)),
      raw(auctionAddress(address)),
      provenance(address),
      getCollection(p.mint).catch(() => null),
      getOffers().catch(() => [] as OfferView[]),
      clock(),
      getHeight(),
    ]);
    const l = listingAcc?.owner === PROGRAM.market ? decodeListing(listingAcc.data) : null;
    const a = auctionAcc?.owner === PROGRAM.market ? decodeAuction(auctionAcc.data) : null;
    const total = coll?.items.length ?? 0;
    const self = coll?.items.find((i) => i.address === address);

    const related = (coll?.items ?? [])
      .filter((i) => i.address !== address)
      .sort(
        (a, b) =>
          Number(Boolean(b.listing)) - Number(Boolean(a.listing)) ||
          Math.abs(Number(a.id) - Number(p.id)) - Math.abs(Number(b.id) - Number(p.id)),
      )
      .slice(0, 6);

    return {
      piece: p,
      listing: l ? viewOf(listingAddress(address), l, p, c, height) : null,
      collection: coll
        ? { address: p.mint, authority: coll.authority, creator: coll.creator, supply: String(coll.minted), nextId: String(total), name: coll.name }
        : null,
      marks,
      rank: self && total > 1 ? { position: self.rank, of: total } : null,
      traits: p.traits.map((tr) => {
        const count = coll?.traits[tr.type]?.[tr.value] ?? 1;
        return { ...tr, count, share: total ? count / total : 1, floor: coll?.traitFloors[tr.type]?.[tr.value] ?? null };
      }),
      related,
      offers: offers.filter((o) => o.nft === address).sort((x, y) => Number(BigInt(y.price) - BigInt(x.price))),
      profile: coll?.profile ?? null,
      auction: a?.open ? auctionView(auctionAddress(address), a, p, c, height) : null,
      collectionOffers: coll?.offers ?? [],
      edition: self?.edition ?? null,
      drop: coll?.drop && coll.drop.open && coll.drop.phase !== "sold-out" && coll.drop.phase !== "ended" ? coll.drop : null,
    };
  });
}

export async function getPiecesByAddress(addresses: string[]): Promise<Piece[]> {
  const rows = await pool(addresses.slice(0, 24), 8, (a) => piece(a));
  return rows.filter((p): p is Piece => p !== null);
}

export async function getCollectionPieces(mint: string, max = PIECES_PER_COLLECTION): Promise<Piece[]> {
  return cached(`collection:${mint}`, 8_000, async () => {
    const acc = await raw(mint);
    const m = acc && decodeNftMint(acc.data);
    if (!m) return [];
    const ids = Array.from({ length: Math.min(Number(m.nextId), max) }, (_, i) => BigInt(i));
    const pieces = await pool(ids, READS, (id) => piece(nftAddress(mint, id)));
    return pieces.filter((p): p is Piece => p !== null);
  });
}

export type HeldCollection = {
  address: string;
  supply: string;
  nextId: string;
  name: string | null;
  royaltyBps: number;
  hasProfile: boolean;
  /** A drop holds the mint authority for now; pieces come from the drop until it closes. */
  inDrop: boolean;
  /** The first piece, which stands in for the collection's cover; null before anything is minted. */
  cover: { address: string; meta: Piece["meta"] } | null;
};

export type OfferWithPiece = OfferView & { piece: Piece | null };

export type Holdings = {
  held: Piece[];
  listed: ListingView[];
  collections: HeldCollection[];
  offersMade: OfferWithPiece[];
  offersReceived: OfferWithPiece[];
  /** Auctions this wallet runs, or is leading. */
  auctions: AuctionView[];
  collectionOffersMade: NamedCollectionOffer[];
  /** Open collection offers on collections this wallet holds pieces in. */
  collectionOffersReceived: NamedCollectionOffer[];
};

export type NamedCollectionOffer = CollectionOfferView & { name: string | null };

/** The collections among `mints` that this wallet runs, itself or through its drop. */
export async function collectionsRunBy(owner: string, mints: string[]): Promise<HeldCollection[]> {
  const rows = await pool(mints, READS, async (address): Promise<HeldCollection | null> => {
    const acc = await raw(address);
    if (!acc || acc.owner !== PROGRAM.nft || acc.data.length !== NFT_MINT_SIZE) return null;
    const m = decodeNftMint(acc.data);
    if (!m) return null;
    const dropped = m.authority === dropAddress(address) ? await account(m.authority).then((d) => d && decodeDrop(d.data)) : null;
    if (m.authority !== owner && dropped?.creator !== owner) return null;
    const [first, profile] = await Promise.all([m.nextId > 0n ? piece(nftAddress(address, 0n)) : null, getCollectionProfile(address)]);
    return {
      address,
      supply: m.supply.toString(),
      nextId: m.nextId.toString(),
      name: profile?.name ?? first?.meta.collection ?? null,
      royaltyBps: profile?.royaltyBps ?? 0,
      hasProfile: Boolean(profile),
      inDrop: Boolean(dropped?.open),
      cover: first ? { address: first.address, meta: first.meta } : null,
    };
  });
  return rows.filter((c): c is HeldCollection => c !== null);
}

/**
 * There is no owner index for NFT accounts, and betanet keeps only a day or
 * two of history. So a wallet's pieces and collections are found two ways: its
 * own recent history, where every NFT it minted, bought or received shows up
 * as a writable account, and every collection Patinaa knows of, read piece by
 * piece. Only a collection the site has never seen, which the wallet has not
 * touched lately, is missed; finding that one needs an indexer.
 */
export function getHoldings(owner: string): Promise<Holdings> {
  return cached(`holdings:${owner}`, 5_000, async () => {
    // Pieces and collections only change hands in calls that reach the NFT program,
    // so the rest of the history (token transfers, reprices, offers) is skipped unread.
    const touched = new Set<string>();
    for (const tx of await historyOf(owner, 100)) {
      if (failed(tx)) continue;
      const programs = [tx.program, ...(tx.readOnlyAccounts ?? [])].map((k) => k.toThruFmt());
      if (!programs.includes(PROGRAM.nft)) continue;
      for (const k of tx.readWriteAccounts ?? []) touched.add(k.toThruFmt());
    }
    touched.delete(owner);
    for (const known of [PROGRAM.market, marketConfigAddress(), vaultAddress()]) touched.delete(known);

    const [accounts, known] = await Promise.all([
      pool([...touched], READS, async (address) => ({ address, acc: await raw(address) })),
      getCollections().catch(() => [] as CollectionSummary[]),
    ]);
    const found = new Map<string, Piece>();
    // Collections from the wallet's own history first, so the one it used last leads.
    const mints = new Set<string>();

    for (const { address, acc } of accounts) {
      if (!acc || acc.owner !== PROGRAM.nft) continue;
      if (acc.data.length === NFT_SIZE) {
        const p = await loadPiece(address, acc);
        if (p && p.owner === owner) found.set(p.address, p);
      } else if (acc.data.length === NFT_MINT_SIZE) {
        mints.add(address);
      }
    }
    for (const c of known) mints.add(c.address);

    const [pieces, collections] = await Promise.all([
      pool(
        known.map((c) => c.address),
        4,
        (mint) => getCollectionPieces(mint).catch(() => [] as Piece[]),
      ),
      collectionsRunBy(owner, [...mints]),
    ]);
    for (const p of pieces.flat()) if (p.owner === owner && !found.has(p.address)) found.set(p.address, p);
    const held = [...found.values()];

    // Lapsed listings stay here: the piece is still in escrow until its seller relists or withdraws it.
    const [listed, offers, auctions, collectionOffers] = await Promise.all([
      allListings().then((rows) => rows.filter((l) => l.open && l.seller === owner)),
      getOffers().catch(() => [] as OfferView[]),
      getAuctions()
        .then((rows) => rows.filter((a) => a.seller === owner || a.bidder === owner))
        .catch(() => [] as AuctionView[]),
      getCollectionOffers().catch(() => [] as CollectionOfferView[]),
    ]);
    held.sort((a, b) => a.mint.localeCompare(b.mint) || Number(BigInt(a.id) - BigInt(b.id)));

    const mine = new Set([...held.map((p) => p.address), ...listed.map((l) => l.nft)]);
    const withPiece = (o: OfferView) => piece(o.nft).then((p) => ({ ...o, piece: p }));
    const [offersMade, offersReceived] = await Promise.all([
      Promise.all(offers.filter((o) => o.buyer === owner).map(withPiece)),
      Promise.all(offers.filter((o) => mine.has(o.nft) && o.buyer !== owner).map(withPiece)),
    ]);
    const heldMints = new Set([...held.map((p) => p.mint), ...listed.map((l) => l.mint)]);
    const named = (o: CollectionOfferView) => getCollectionProfile(o.mint).then((p) => ({ ...o, name: p?.name ?? null }), () => ({ ...o, name: null }));
    const [collectionOffersMade, collectionOffersReceived] = await Promise.all([
      Promise.all(collectionOffers.filter((o) => o.buyer === owner).map(named)),
      Promise.all(collectionOffers.filter((o) => heldMints.has(o.mint) && o.buyer !== owner).map(named)),
    ]);
    return { held, listed, collections, offersMade, offersReceived, auctions, collectionOffersMade, collectionOffersReceived };
  });
}

/** Market-wide views built from the per-account reads; cheap to rebuild once those are warm. */
const SHARED = ["market-index", "listings", "market-history", "studio-mints", "activity", "offers", "auctions", "collections", "collection-rows", "search-index", "collection-offers", "drops"];
const SHARED_PREFIXES = ["collection-detail:", "collection:", "drop:"];

/**
 * Anyone can call the refresh route, so the market-wide views are dropped at
 * most this often; otherwise a loop of refreshes would make every page load
 * rebuild them from the chain. Per-piece keys always go.
 */
const SHARED_EVERY_MS = 15_000;
let sharedDroppedAt = 0;

/** Views the trader looks at right after a trade: dropped from the shared cache at once. */
const AT_ONCE = /^(detail|holdings):/;

/**
 * Drops the trader's own views from the shared data cache too, so they show
 * the result. The market-wide views are left to their short ttl: the cache
 * rebuilds an expired entry behind the scenes, but one dropped by tag is
 * rebuilt while the next visitor waits, which takes seconds for those. Next
 * accepts this only inside a route handler or server action.
 */
function expireShared(keys: string[]) {
  try {
    for (const k of keys) if (AT_ONCE.test(k)) revalidateTag(k, { expire: 0 });
  } catch {}
}

/**
 * After a confirmed trade, drop exactly what it could have changed: the pieces,
 * their listing accounts, the signer's offers and holdings, and the views over
 * them. Everything else stays warm.
 */
export function forgetTrade({
  nfts,
  owner,
  mint = null,
}: {
  nfts: string[];
  owner: string | null;
  mint?: string | null;
}) {
  const now = Date.now();
  const dropShared = now - sharedDroppedAt >= SHARED_EVERY_MS;
  if (dropShared) sharedDroppedAt = now;
  const keys = dropShared ? [...SHARED] : [];
  if (mint) keys.push(`info:${mint}`, `profile:${mint}`, `raw:${infoAddress(mint)}`, `collection-detail:${mint}`, `drop:${mint}`, `raw:${dropAddress(mint)}`, `collection:${mint}`);
  if (mint && owner) keys.push(`raw:${collectionOfferAddress(mint, owner)}`);
  if (owner) keys.push(`wallet-profile:${owner}`);
  for (const nft of nfts) {
    keys.push(`piece:${nft}`, `detail:${nft}`, `raw:${listingAddress(nft)}`, `raw:${auctionAddress(nft)}`);
    if (owner) keys.push(`raw:${offerAddress(nft, owner)}`);
  }
  if (owner) keys.push(`holdings:${owner}`);
  for (const k of keys) memo.delete(k);
  if (dropShared) for (const k of [...memo.keys()]) if (SHARED_PREFIXES.some((p) => k.startsWith(p))) memo.delete(k);
  if (process.env.NEXT_RUNTIME) expireShared(keys);
}

export function getHeight(): Promise<string | null> {
  return cached("height", 4_000, async () => {
    const h = await retry(() => thru.blocks.getBlockHeight()).catch(() => null);
    return h ? h.finalized.toString() : null;
  });
}

export type ActivityRow = MarketEvent & {
  signature: string;
  slot: string;
  at: number | null;
  piece: Piece | null;
};

/**
 * The market program's own events are the feed. The event index filters by
 * program and payload size on the node, and stamps each event with its block
 * time, so one request covers the whole ledger.
 */
export type MarketRow = Omit<ActivityRow, "piece">;

/**
 * The market's first event on betanet, and the robot's first. Every event
 * before the robot's is a real one.
 */
const MARKET_FROM_SLOT = 4_587_321n;
const ROBOT_FROM_SLOT = 9_989_755n;

/** The event kinds the robot makes; it never sells, offers, bids, mints or runs a drop. */
const ROBOT_KINDS = Object.entries(EVENT_KIND)
  .filter(([, kind]) => ["listed", "repriced", "withdrawn", "auctioned", "unsold"].includes(kind))
  .map(([code]) => Number(code));

/**
 * The node's filter for events that cannot be the robot's. Since it started,
 * an event is kept when it came through another program (a passkey wallet
 * calls the market for its owner; the robot calls it directly, as program 1 of
 * its transaction) or when it is a kind the robot never makes. A script
 * listing straight from a key after that is left out with the robot.
 */
export const REAL_EVENTS = `(event.slot < uint(${ROBOT_FROM_SLOT}) || event.program_idx != uint(1) || (${ROBOT_KINDS.map((k) => `first1Byte(event.payload) != uint(${k})`).join(" && ")}))`;

/** Market events of the given size, newest first, as the node's event index filters them. */
export const MARKET_EVENTS = "event.program.value == params.address && event.payload_size == uint(74)";

/**
 * History is read in stretches of this many slots, about a day. The node
 * answers a filter that leaves out most events with many empty pages, but
 * within a slot range it stops at the range's end, so a stretch takes a few
 * requests. One that is over never changes and is read about once a day.
 */
const STRETCH_SLOTS = 500_000n;

/** The real market events in [from, to), newest first; to null reads up to the newest. */
async function eventsBetween(from: bigint, to: bigint | null): Promise<MarketRow[]> {
  const filter = new Filter({
    expression: `${MARKET_EVENTS} && ${REAL_EVENTS} && event.slot >= params.slot${to === null ? "" : " && event.slot < params.u64"}`,
    params: {
      address: FilterParamValue.pubkey(PROGRAM.market),
      slot: FilterParamValue.uint(from),
      ...(to === null ? {} : { u64: FilterParamValue.uint(to) }),
    },
  });
  const rows: MarketRow[] = [];
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const list = await retry(() => thru.events.list({ filter, page: new PageRequest({ pageSize: 200, pageToken }) }));
    for (const ev of list.events) {
      const e = ev.payload ? decodeEvent(ev.payload) : null;
      if (!e) continue;
      rows.push({
        ...e,
        signature: ev.transactionSignature ? encodeSignature(ev.transactionSignature) : "",
        slot: String(ev.slot ?? ""),
        at: ev.blockTimestampNs ? Number(ev.blockTimestampNs / 1_000_000n) : null,
      });
    }
    pageToken = list.page?.nextPageToken || undefined;
  } while (pageToken && ++pages < 1_000);
  return rows;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A build renders pages in many workers at once, each with its own memory, and
 * all of them reading the whole history would run into the node's rate limit.
 * The finished stretches are left to the first visit after the deploy.
 */
const BUILDING = process.env.NEXT_PHASE === "phase-production-build";

/**
 * Every real market event since the market opened, newest first: the stretch
 * still running, read each time, on top of the finished ones, each kept for a
 * day.
 */
export function marketEvents(): Promise<MarketRow[]> {
  return cached("market-history", 30_000, async () => {
    const height = await getHeight();
    if (!height) throw new Error("the node gave no height");
    const current = (BigInt(height) / STRETCH_SLOTS) * STRETCH_SLOTS;
    const finished: bigint[] = [];
    if (!BUILDING) for (let start = (MARKET_FROM_SLOT / STRETCH_SLOTS) * STRETCH_SLOTS; start < current; start += STRETCH_SLOTS) finished.unshift(start);
    // Two stretches at a time, and one the node will not answer now is left out of this copy, not all of them.
    const [latest, older] = await Promise.all([
      eventsBetween(current, null),
      pool(finished, 2, (start) =>
        cached(`history:${start}`, DAY_MS, () => eventsBetween(start, start + STRETCH_SLOTS)).catch(() => [] as MarketRow[]),
      ),
    ]);
    return [...latest, ...older.flat()];
  });
}

/** When each slot's block was made. That never changes, so each is asked for once. */
const slotTimes: Map<string, number> = ((globalThis as { __patinaSlotTimes?: Map<string, number> }).__patinaSlotTimes ??= new Map());

/** A slot's block time from the node, or the clock's estimate when the node has none. */
async function slotTime(slot: bigint, c: Clock | null): Promise<number | null> {
  const key = String(slot);
  const known = slotTimes.get(key);
  if (known !== undefined) return known;
  try {
    const metrics = (await retry(() => thru.ctx.query.getSlotMetrics({ slot }, thru.ctx.callOptions))) as {
      blockTimestamp?: { seconds: bigint; nanos: number };
    };
    const t = metrics.blockTimestamp;
    if (!t) return timeOf(c, slot);
    const ms = Number(t.seconds) * 1000 + Math.floor(t.nanos / 1e6);
    slotTimes.set(key, ms);
    if (slotTimes.size > 5_000) slotTimes.delete(slotTimes.keys().next().value!);
    return ms;
  } catch {
    return timeOf(c, slot);
  }
}

/**
 * A creator minting from the studio calls the NFT program alone, which emits
 * no events, so those mints are read from each collection's own history: a
 * call that wrote the collection and one of its pieces, the first such call
 * for each piece. The collection's authority made it. A mint through a drop is
 * in the market's events already.
 */
function studioMints(): Promise<MarketRow[]> {
  return cached("studio-mints", 60_000, async () => {
    const [collections, c] = await Promise.all([getCollections(), clock()]);
    const found = await pool(collections, 4, async ({ address: mint }): Promise<MarketRow[]> => {
      const acc = await account(mint).catch(() => null);
      const m = acc?.owner === PROGRAM.nft ? decodeNftMint(acc.data) : null;
      // While a drop holds the mint key, every mint goes through the market and has its event.
      if (!m || m.authority === dropAddress(mint)) return [];
      const pieces = new Set(Array.from({ length: Math.min(Number(m.nextId), PIECES_PER_COLLECTION) }, (_, i) => nftAddress(mint, BigInt(i))));
      const rows: MarketRow[] = [];
      const seen = new Set<string>();
      const txs = (await historyOf(mint, 50)).filter((tx) => !failed(tx)).sort((a, b) => Number(BigInt(a.slot ?? 0) - BigInt(b.slot ?? 0)));
      for (const tx of txs) {
        const wrote = (tx.readWriteAccounts ?? []).map((key) => key.toThruFmt());
        // Only a mint writes to the collection itself (its next id); a listing or a sale only reads it.
        if (!wrote.includes(mint)) continue;
        for (const nft of wrote) {
          if (!pieces.has(nft) || seen.has(nft)) continue;
          seen.add(nft);
          const signature = tx.getSignature()?.toThruFmt() ?? "";
          const at = tx.slot === undefined ? null : await slotTime(tx.slot, c);
          rows.push({ kind: "minted", nft, actor: m.authority, price: "0", currency: null, signature, slot: String(tx.slot ?? ""), at });
        }
      }
      return rows;
    });
    return found.flat();
  });
}

/**
 * Everything that happened on Patinaa, newest first: the market's events and
 * the studio's mints. A drop mint shows up in both; its market event stays.
 */
export async function siteEvents(): Promise<MarketRow[]> {
  const [market, studio] = await Promise.all([marketEvents(), studioMints().catch(() => [] as MarketRow[])]);
  const traded = new Set(market.map((e) => `${e.signature}:${e.nft}`));
  const extra = studio.filter((e) => !traded.has(`${e.signature}:${e.nft}`));
  return [...market, ...extra].sort((a, b) => Number(BigInt(b.slot || "0") - BigInt(a.slot || "0")));
}

export function getActivity(): Promise<ActivityRow[]> {
  return cached("activity", 30_000, async () => {
    const rows = (await siteEvents()).slice(0, 100);
    const pieces = new Map<string, Piece | null>();
    await pool([...new Set(rows.map((r) => coverOf(r.kind, r.nft)))], READS, async (nft) => pieces.set(nft, await piece(nft)));
    return rows.map((r) => ({ ...r, piece: pieces.get(coverOf(r.kind, r.nft)) ?? null }));
  });
}

type Pair = { THRU: string | null; THRUSD: string | null };

const minOf = (values: bigint[]) => (values.length ? values.reduce((a, b) => (b < a ? b : a)).toString() : null);
const sumOf = (values: bigint[]) => values.reduce((a, b) => a + b, 0n).toString();

export type CollectionItem = Piece & {
  listing: { address: string; price: string; currency: Currency; seller: string } | null;
  auction: { address: string; bid: string; reserve: string; currency: Currency; endsAt: number | null } | null;
  holder: string;
  rank: number;
  /** For pieces that share their artwork: which copy, and of how many. of is null while an open edition still mints. */
  edition: { number: number; of: number | null } | null;
};

export type CollectionDetail = {
  address: string;
  name: string | null;
  profile: CollectionProfile | null;
  info: CollectionInfo | null;
  verified: boolean;
  /** Open collection offers, best first in each currency. */
  offers: CollectionOfferView[];
  authority: string;
  /** Who the collection belongs to: the authority, or while a drop holds that, the drop's creator. */
  creator: string;
  minted: number;
  /** Numbers given out so far; past PIECES_PER_COLLECTION the page shows only the first ones. */
  nextId: number;
  items: CollectionItem[];
  traits: TraitTable;
  /** The cheapest fixed-price listing carrying each trait value. */
  traitFloors: Record<string, Record<string, Pair>>;
  stats: { listed: number; owners: number; sales: number; floor: Pair; volume: Pair };
  /** The collection's drop, if it ever ran one. */
  drop: DropView | null;
};

export function getCollection(mint: string): Promise<CollectionDetail | null> {
  return cached(`collection-detail:${mint}`, 8_000, async () => {
    const acc = await raw(mint);
    const m = acc && acc.owner === PROGRAM.nft ? decodeNftMint(acc.data) : null;
    if (!m) return null;

    const [pieces, listings, events, profile, auctions, info, offers] = await Promise.all([
      getCollectionPieces(mint),
      allListings(),
      marketEvents().catch(() => [] as MarketRow[]),
      getCollectionProfile(mint),
      getAuctions().catch(() => [] as AuctionView[]),
      getCollectionInfo(mint).catch(() => null),
      getCollectionOffers().catch(() => [] as CollectionOfferView[]),
    ]);
    const dropAcc = await account(dropAddress(mint));
    const dropState = dropAcc?.owner === PROGRAM.market ? decodeDrop(dropAcc.data) : null;
    const [c, height] = dropState ? await Promise.all([clock(), dropHeight()]) : [null, null];
    const drop = dropState ? await dropView(dropAddress(mint), dropState, c, height).catch(() => null) : null;

    // Pieces sharing one metadata URI are copies of one edition, numbered in mint order.
    const copies = new Map<string, string[]>();
    for (const p of [...pieces].sort((a, b) => Number(BigInt(a.id) - BigInt(b.id)))) copies.set(p.uri, [...(copies.get(p.uri) ?? []), p.address]);
    const editionOf = (p: Piece): CollectionItem["edition"] => {
      const group = copies.get(p.uri) ?? [];
      const live = drop && drop.edition && drop.open && drop.uri === p.uri && drop.phase !== "sold-out" && drop.phase !== "ended";
      if (group.length < 2 && !live) return null;
      return { number: group.indexOf(p.address) + 1, of: live ? (drop.supply === "0" ? null : Number(drop.supply)) : group.length };
    };

    const open = new Map(listings.filter((l) => l.open && !l.lapsed && l.mint === mint).map((l) => [l.nft, l]));
    const live = new Map(auctions.filter((a) => a.mint === mint).map((a) => [a.nft, a]));
    const table = tally(pieces.map((p) => p.traits));

    const scored = pieces.map((p) => ({ p, score: rarityScore(p.traits, table, pieces.length) }));
    const ranks = new Map([...scored].sort((a, b) => b.score - a.score).map((x, i) => [x.p.address, i + 1]));

    const items: CollectionItem[] = pieces.map((p) => {
      const l = open.get(p.address);
      const a = live.get(p.address);
      return {
        ...p,
        listing: l ? { address: l.address, price: l.price, currency: l.currency, seller: l.seller } : null,
        auction: a ? { address: a.address, bid: a.bid, reserve: a.reserve, currency: a.currency, endsAt: a.endsAt } : null,
        holder: l ? l.seller : a ? a.seller : p.owner,
        rank: ranks.get(p.address) ?? pieces.length,
        edition: editionOf(p),
      };
    });

    const traitFloors: CollectionDetail["traitFloors"] = {};
    for (const i of items) {
      if (!i.listing) continue;
      for (const t of i.traits) {
        const slot = ((traitFloors[t.type] ??= {})[t.value] ??= { THRU: null, THRUSD: null });
        const cur = slot[i.listing.currency];
        if (cur === null || BigInt(i.listing.price) < BigInt(cur)) slot[i.listing.currency] = i.listing.price;
      }
    }

    const inCollection = new Set(pieces.map((p) => p.address));
    const sold = events.filter((e) => e.kind === "sold" && inCollection.has(e.nft));
    const openRows = [...open.values()];
    const floorIn = (c: Currency) => minOf(openRows.filter((l) => l.currency === c).map((l) => BigInt(l.price)));
    const volumeIn = (c: Currency) => sumOf(sold.filter((a) => a.currency === c).map((a) => BigInt(a.price)));

    return {
      address: mint,
      name: profile?.name ?? pieces.find((p) => p.meta.collection)?.meta.collection ?? null,
      profile,
      info,
      verified: isVerified(info, profile),
      offers: offers.filter((o) => o.mint === mint),
      authority: m.authority,
      creator: dropState && m.authority === dropAddress(mint) ? dropState.creator : m.authority,
      minted: Number(m.supply),
      nextId: Number(m.nextId),
      items,
      traits: table,
      traitFloors,
      stats: {
        listed: open.size,
        owners: new Set(items.map((i) => i.holder)).size,
        sales: sold.length,
        floor: { THRU: floorIn("THRU"), THRUSD: floorIn("THRUSD") },
        volume: { THRU: volumeIn("THRU"), THRUSD: volumeIn("THRUSD") },
      },
      drop,
    };
  });
}

export type CollectionSummary = {
  address: string;
  name: string | null;
  listed: number;
  floor: Pair;
  cover: Piece;
};

/** Every collection that has given itself a name on chain. */
async function namedMints(): Promise<string[]> {
  const addresses = await fewOfSize(COLLECTION_SIZE);
  const rows = await pool(addresses, READS, async (address) => {
    const acc = await account(address);
    return acc?.owner === PROGRAM.market ? (decodeCollection(acc.data)?.mint ?? null) : null;
  });
  return rows.filter((m): m is string => m !== null);
}

/**
 * Collections that have traded, plus every named one that has minted at least
 * a piece, so a collection selling only through a drop is still listed,
 * searchable and checked against look-alike names.
 */
export function getCollections(): Promise<CollectionSummary[]> {
  return cached("collections", 10_000, async () => {
    const [listings, named] = await Promise.all([allListings(), namedMints().catch(() => [] as string[])]);
    const byMint = new Map<string, ListingView[]>();
    for (const l of listings) byMint.set(l.mint, [...(byMint.get(l.mint) ?? []), l]);

    const traded = [...byMint.entries()].map(([address, rows]) => {
      const open = rows.filter((r) => r.open);
      const floorIn = (c: Currency) => minOf(open.filter((r) => r.currency === c).map((r) => BigInt(r.price)));
      return {
        address,
        name: rows.find((r) => r.piece.meta.collection)?.piece.meta.collection ?? null,
        listed: open.length,
        floor: { THRU: floorIn("THRU"), THRUSD: floorIn("THRUSD") },
        cover: (open[0] ?? rows[0]).piece,
      };
    });

    const quiet = await pool(
      named.filter((mint) => !byMint.has(mint)),
      READS,
      async (address): Promise<CollectionSummary | null> => {
        const [first, profile] = await Promise.all([piece(nftAddress(address, 0n)), getCollectionProfile(address).catch(() => null)]);
        if (!first) return null;
        const none = { THRU: null, THRUSD: null };
        return { address, name: profile?.name ?? first.meta.collection ?? null, listed: 0, floor: none, cover: first };
      },
    );

    return [...traded, ...quiet.filter((c): c is CollectionSummary => c !== null)].sort((a, b) => b.listed - a.listed);
  });
}

export type Profile = Holdings & { activity: ActivityRow[] };

export async function getProfile(address: string): Promise<Profile> {
  const [holdings, activity] = await Promise.all([getHoldings(address), getActivity().catch(() => [] as ActivityRow[])]);
  const mine = new Set([...holdings.held.map((p) => p.address), ...holdings.listed.map((l) => l.nft)]);
  return {
    ...holdings,
    activity: activity.filter((a) => a.actor === address || mine.has(a.nft)).slice(0, 60),
  };
}

export function getCollectionProfile(mint: string): Promise<CollectionProfile | null> {
  return cached(`profile:${mint}`, 15_000, async () => {
    const acc = await raw(collectionProfileAddress(mint));
    return acc && acc.owner === PROGRAM.market && acc.data.length === COLLECTION_SIZE ? decodeCollection(acc.data) : null;
  });
}

export type OfferView = {
  address: string;
  nft: string;
  mint: string;
  buyer: string;
  price: string;
  currency: Currency;
  createdSlot: string;
  expirySlot: string;
  expiresAt: number | null;
};

/** Open offers across the market. */
export function getOffers(): Promise<OfferView[]> {
  return cached("offers", 6_000, async () => {
    const [addresses, c, height] = await Promise.all([fewOfSize(OFFER_SIZE), clock(), getHeight()]);
    const rows = await pool(addresses, READS, async (address) => {
      const acc = await account(address);
      const o = acc && decodeOffer(acc.data);
      if (!o || !o.open) return null;
      if (o.expirySlot && height && o.expirySlot < BigInt(height)) return null;
      return {
        address,
        nft: o.nft,
        mint: o.mint,
        buyer: o.buyer,
        price: o.price.toString(),
        currency: o.currency,
        createdSlot: o.createdSlot.toString(),
        expirySlot: o.expirySlot.toString(),
        expiresAt: o.expirySlot ? timeOf(c, o.expirySlot) : null,
      };
    });
    return rows.filter((r): r is OfferView => r !== null);
  });
}

export type AuctionView = {
  address: string;
  nft: string;
  mint: string;
  seller: string;
  payout: string;
  currency: Currency;
  stepBps: number;
  reserve: string;
  bid: string;
  bids: string;
  bidder: string | null;
  refund: string | null;
  /** The least the next bid may be. */
  next: string;
  startSlot: string;
  endSlot: string;
  endsAt: number | null;
  /** Past its end slot at read time; waiting for anyone to settle it. */
  ended: boolean;
  /** Whether the piece is still on the auction account; its collection's authority can take it out. */
  held: boolean;
  piece: Piece;
};

function auctionView(address: string, a: Auction, p: Piece, c: Clock | null, height: string | null): AuctionView {
  return {
    address,
    nft: a.nft,
    mint: a.mint,
    seller: a.seller,
    payout: a.payout,
    currency: a.currency,
    stepBps: a.stepBps,
    reserve: a.reserve.toString(),
    bid: a.bid.toString(),
    bids: a.bids.toString(),
    bidder: a.bidder,
    refund: a.refund,
    next: nextBid(a).toString(),
    startSlot: a.startSlot.toString(),
    endSlot: a.endSlot.toString(),
    endsAt: timeOf(c, a.endSlot),
    ended: height !== null && BigInt(height) > a.endSlot,
    held: p.owner === address,
    piece: p,
  };
}

/** Open auctions, soonest to close first. Ones past their end stay until someone settles them. */
export function getAuctions(): Promise<AuctionView[]> {
  return cached("auctions", 6_000, async () => {
    const [{ auctions: addresses }, c, height] = await Promise.all([marketAccounts(), clock(), getHeight()]);
    const rows = await pool(addresses, READS, async (address) => {
      const acc = await account(address);
      const a = acc && decodeAuction(acc.data);
      if (!a?.open) return null;
      const p = await tradedPiece(a.nft);
      return p ? auctionView(address, a, p, c, height) : null;
    });
    return rows
      .filter((r): r is AuctionView => r !== null)
      .sort((x, y) => Number(x.ended) - Number(y.ended) || Number(BigInt(x.endSlot) - BigInt(y.endSlot)));
  });
}

export function getVault(): Promise<{ address: string; usdAccount: string } | null> {
  return cached("vault", 60_000, async () => {
    const address = vaultAddress();
    const acc = await raw(address);
    const v = acc && acc.owner === PROGRAM.market ? decodeVault(acc.data) : null;
    return v ? { address, usdAccount: v.usdAccount } : null;
  });
}

/** Current height and the observed pace, so the browser can turn "3 days" into a slot. */
export async function getChainClock(): Promise<{ height: string; msPerSlot: number } | null> {
  const [height, c] = await Promise.all([getHeight(), clock()]);
  return height && c ? { height, msPerSlot: c.msPerSlot } : null;
}

/**
 * The badge counts only while the collection still goes by the name it was
 * verified under; a rename afterwards needs checking again.
 */
export function isVerified(info: CollectionInfo | null, profile: CollectionProfile | null) {
  return Boolean(info?.verified && info.verifiedName && profile?.name && info.verifiedName === profile.name);
}

export function getCollectionInfo(mint: string): Promise<CollectionInfo | null> {
  return cached(`info:${mint}`, 15_000, async () => {
    const acc = await raw(infoAddress(mint));
    return acc && acc.owner === PROGRAM.market && acc.data.length === INFO_SIZE ? decodeInfo(acc.data) : null;
  });
}

/** Mints carrying the badge, for filters and look-alike checks. */
export async function getVerifiedMints(mints: string[]): Promise<Set<string>> {
  const rows = await pool(mints, READS, async (m) => {
    const [info, profile] = await Promise.all([getCollectionInfo(m).catch(() => null), getCollectionProfile(m).catch(() => null)]);
    return isVerified(info, profile) ? m : null;
  });
  return new Set(rows.filter((m): m is string => m !== null));
}

export function getWalletProfile(owner: string): Promise<WalletProfile | null> {
  return cached(`wallet-profile:${owner}`, 15_000, async () => {
    const acc = await raw(profileAddress(owner));
    return acc && acc.owner === PROGRAM.market && acc.data.length === PROFILE_SIZE ? decodeProfile(acc.data) : null;
  });
}

export type CollectionOfferView = {
  address: string;
  mint: string;
  buyer: string;
  price: string;
  currency: Currency;
  quantity: string;
  filled: string;
  expirySlot: string;
  expiresAt: number | null;
};

/** Open collection offers across the market, best price first. */
export function getCollectionOffers(): Promise<CollectionOfferView[]> {
  return cached("collection-offers", 6_000, async () => {
    const [addresses, c, height] = await Promise.all([fewOfSize(COLL_OFFER_SIZE), clock(), getHeight()]);
    const rows = await pool(addresses, READS, async (address) => {
      const acc = await account(address);
      const o = acc && decodeCollectionOffer(acc.data);
      if (!o || !o.open || o.quantity === 0n) return null;
      if (o.expirySlot && height && o.expirySlot < BigInt(height)) return null;
      return {
        address,
        mint: o.mint,
        buyer: o.buyer,
        price: o.price.toString(),
        currency: o.currency,
        quantity: o.quantity.toString(),
        filled: o.filled.toString(),
        expirySlot: o.expirySlot.toString(),
        expiresAt: o.expirySlot ? timeOf(c, o.expirySlot) : null,
      } satisfies CollectionOfferView;
    });
    return rows
      .filter((r): r is CollectionOfferView => r !== null)
      .sort((a, b) => (a.currency !== b.currency ? (a.currency === "THRUSD" ? -1 : 1) : Number(BigInt(b.price) - BigInt(a.price))));
  });
}

export type DropPhase = "upcoming" | "allowlist" | "public" | "sold-out" | "ended";

export type DropView = {
  address: string;
  mint: string;
  name: string | null;
  verified: boolean;
  about: string | null;
  creator: string;
  royaltyBps: number;
  open: boolean;
  phase: DropPhase;
  currency: Currency;
  price: string;
  allowPrice: string;
  walletLimit: number;
  /** "0" for an open edition. */
  supply: string;
  minted: string;
  startSlot: string;
  publicSlot: string;
  endSlot: string;
  startsAt: number | null;
  publicAt: number | null;
  endsAt: number | null;
  /** Whether there is an allowlist phase at all. */
  hasAllowlist: boolean;
  /** Every piece is the same artwork. */
  edition: boolean;
  uri: string;
  firstId: string;
  /** Mint receipts from an earlier drop of the same collection do not count against this one. */
  openedSlot: string;
  /** What the next piece will look like. */
  preview: PieceMeta;
  nextNumber: string;
};

function phaseOf(d: Drop, height: bigint | null): DropPhase {
  if (d.supply && d.minted >= d.supply) return "sold-out";
  if (!d.open) return "ended";
  if (height === null) return "public";
  if (d.endSlot && height > d.endSlot) return "ended";
  if (height < d.startSlot) return "upcoming";
  return height < d.publicSlot ? "allowlist" : "public";
}

/**
 * preview picks which piece stands for the drop: lists show its first, which
 * keeps their metadata fetches cached; the drop page shows the next one up.
 */
async function dropView(address: string, d: Drop, c: Clock | null, height: string | null, preview: "first" | "next" = "first"): Promise<DropView> {
  const [profile, info, mintAcc] = await Promise.all([
    getCollectionProfile(d.mint).catch(() => null),
    getCollectionInfo(d.mint).catch(() => null),
    account(d.mint),
  ]);
  const nextId = (mintAcc && decodeNftMint(mintAcc.data)?.nextId) ?? d.firstId + d.minted;
  const shown = await resolveMeta(dropUri(d.uri, preview === "next" ? nextId + 1n : d.firstId + 1n));
  return {
    address,
    mint: d.mint,
    name: profile?.name ?? null,
    verified: isVerified(info, profile),
    about: info?.about || null,
    creator: d.creator,
    royaltyBps: profile?.royaltyBps ?? 0,
    open: d.open,
    phase: phaseOf(d, height ? BigInt(height) : null),
    currency: d.currency,
    price: d.price.toString(),
    allowPrice: d.allowPrice.toString(),
    walletLimit: d.walletLimit,
    supply: d.supply.toString(),
    minted: d.minted.toString(),
    startSlot: d.startSlot.toString(),
    publicSlot: d.publicSlot.toString(),
    endSlot: d.endSlot.toString(),
    startsAt: timeOf(c, d.startSlot),
    publicAt: timeOf(c, d.publicSlot),
    endsAt: d.endSlot ? timeOf(c, d.endSlot) : null,
    hasAllowlist: d.publicSlot > d.startSlot,
    edition: !d.uri.includes("{n}"),
    uri: d.uri,
    firstId: d.firstId.toString(),
    openedSlot: d.openedSlot.toString(),
    preview: { ...(profile?.name ? { ...shown, collection: profile.name } : shown), plateSrc: platePath(shown.plate ?? d.mint) },
    nextNumber: (nextId + 1n).toString(),
  };
}

/**
 * A drop's phase turns on the exact height, so it is read fresh here rather
 * than from the shared cache, which may answer with one a few minutes old.
 */
async function dropHeight(): Promise<string | null> {
  const h = await retry(() => thru.blocks.getBlockHeight()).catch(() => null);
  return h ? h.finalized.toString() : getHeight();
}

const PHASE_ORDER: Record<DropPhase, number> = { public: 0, allowlist: 1, upcoming: 2, "sold-out": 3, ended: 4 };

/** Every drop the market has run, live ones first. */
export function getDrops(): Promise<DropView[]> {
  return cached("drops", 8_000, async () => {
    const [addresses, c, height] = await Promise.all([fewOfSize(DROP_SIZE), clock(), dropHeight()]);
    const rows = await pool(addresses, READS, async (address) => {
      const acc = await account(address);
      const d = acc && decodeDrop(acc.data);
      return d ? dropView(address, d, c, height) : null;
    });
    return rows
      .filter((r): r is DropView => r !== null)
      .sort((a, b) => PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase] || Number(BigInt(b.startSlot) - BigInt(a.startSlot)));
  });
}

export type DropMint = { piece: Piece; at: number | null; price: string | null };

export type DropDetail = DropView & {
  /** Pieces minted in this drop, newest first. */
  recent: DropMint[];
  collectors: number;
};

export function getDrop(mint: string): Promise<DropDetail | null> {
  return cached(`drop:${mint}`, 4_000, async () => {
    const address = dropAddress(mint);
    const [acc, c, height] = await Promise.all([raw(address), clock(), dropHeight()]);
    const d = acc && acc.owner === PROGRAM.market ? decodeDrop(acc.data) : null;
    if (!d) return null;
    const [view, pieces, events] = await Promise.all([
      dropView(address, d, c, height, "next"),
      getCollectionPieces(mint),
      marketEvents().catch(() => [] as MarketRow[]),
    ]);
    const minted = new Map(events.filter((e) => e.kind === "minted").map((e) => [e.nft, e]));
    const ours = pieces.filter((p) => BigInt(p.id) >= d.firstId && BigInt(p.id) < d.firstId + d.minted).sort((a, b) => Number(BigInt(b.id) - BigInt(a.id)));
    return {
      ...view,
      recent: ours.slice(0, 24).map((p) => ({ piece: p, at: minted.get(p.address)?.at ?? null, price: minted.get(p.address)?.price ?? null })),
      collectors: new Set(ours.map((p) => p.owner)).size,
    };
  });
}
