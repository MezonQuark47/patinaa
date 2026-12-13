import { encodeAddress } from "@thru/sdk/helpers";

import { CURRENCY_BY_CODE, type Currency } from "./network";
import { cleanText } from "./metadata";

class Reader {
  private view: DataView;
  private at = 0;

  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  u8() {
    return this.view.getUint8(this.at++);
  }
  u16() {
    const v = this.view.getUint16(this.at, true);
    this.at += 2;
    return v;
  }
  u32() {
    const v = this.view.getUint32(this.at, true);
    this.at += 4;
    return v;
  }
  u64() {
    const v = this.view.getBigUint64(this.at, true);
    this.at += 8;
    return v;
  }
  key() {
    const v = encodeAddress(this.bytes.subarray(this.at, this.at + 32));
    this.at += 32;
    return v;
  }
  raw(n: number) {
    const v = this.bytes.subarray(this.at, this.at + n);
    this.at += n;
    return v;
  }
  /** A zero-padded UTF-8 field, cleaned of anything that could disguise it. */
  text(n: number, limit = n) {
    const raw = this.raw(n);
    const end = raw.indexOf(0);
    return cleanText(new TextDecoder().decode(end === -1 ? raw : raw.subarray(0, end)), limit);
  }
}

/** Listings from before 3.0 have no expiry; relisting or repricing widens them. */
export const LISTING_SIZE = 196;
export const LISTING_V2_SIZE = 204;
export const CONFIG_SIZE = 131;
export const NFT_SIZE = 337;
export const NFT_MINT_SIZE = 49;

export type Listing = {
  open: boolean;
  currency: Currency;
  nft: string;
  mint: string;
  seller: string;
  payout: string;
  price: bigint;
  listedSlot: bigint;
  lastBuyer: string;
  lastPrice: bigint;
  lastCurrency: Currency;
  sales: bigint;
  /** Slot after which the listing can no longer be bought; 0 for never. */
  expirySlot: bigint;
};

export function decodeListing(data: Uint8Array): Listing | null {
  const v1 = data.length === LISTING_SIZE && data[0] === 2;
  const v2 = data.length === LISTING_V2_SIZE && data[0] === 8;
  if (!v1 && !v2) return null;
  const r = new Reader(data);
  r.u8();
  return {
    open: r.u8() === 1,
    currency: CURRENCY_BY_CODE[r.u8()] ?? "THRU",
    nft: r.key(),
    mint: r.key(),
    seller: r.key(),
    payout: r.key(),
    price: r.u64(),
    listedSlot: r.u64(),
    lastBuyer: r.key(),
    lastPrice: r.u64(),
    lastCurrency: CURRENCY_BY_CODE[r.u8()] ?? "THRU",
    sales: r.u64(),
    expirySlot: v2 ? r.u64() : 0n,
  };
}

export type MarketConfig = {
  feeBps: number;
  admin: string;
  treasury: string;
  treasuryUsd: string;
  usdMint: string;
};

export function decodeConfig(data: Uint8Array): MarketConfig | null {
  if (data.length !== CONFIG_SIZE || data[0] !== 1) return null;
  const r = new Reader(data);
  r.u8();
  return { feeBps: r.u16(), admin: r.key(), treasury: r.key(), treasuryUsd: r.key(), usdMint: r.key() };
}

export type Nft = {
  mint: string;
  owner: string;
  id: bigint;
  flags: bigint;
  uri: string;
};

export const NFT_FLAG_OWNER_TRANSFER = 1n;
export const NFT_FLAG_OWNER_BURN = 2n;

export function decodeNft(data: Uint8Array): Nft | null {
  if (data.length !== NFT_SIZE || data[0] !== 2) return null;
  const r = new Reader(data);
  r.u8();
  const mint = r.key();
  const owner = r.key();
  const id = r.u64();
  const flags = r.u64();
  const uriBytes = r.raw(256);
  const end = uriBytes.indexOf(0);
  const uri = new TextDecoder().decode(end === -1 ? uriBytes : uriBytes.subarray(0, end));
  return { mint, owner, id, flags, uri };
}

export type NftMint = {
  authority: string;
  supply: bigint;
  nextId: bigint;
};

export function decodeNftMint(data: Uint8Array): NftMint | null {
  if (data.length !== NFT_MINT_SIZE || data[0] !== 1) return null;
  const r = new Reader(data);
  r.u8();
  return { authority: r.key(), supply: r.u64(), nextId: r.u64() };
}

export const canOwnerTransfer = (nft: Nft) => (nft.flags & NFT_FLAG_OWNER_TRANSFER) !== 0n;

export const COLLECTION_SIZE = 147;
export const OFFER_SIZE = 123;
export const VAULT_SIZE = 33;

export type CollectionProfile = {
  royaltyBps: number;
  mint: string;
  creator: string;
  creatorUsd: string;
  name: string | null;
};

export function decodeCollection(data: Uint8Array): CollectionProfile | null {
  if (data.length !== COLLECTION_SIZE || data[0] !== 3) return null;
  const r = new Reader(data);
  r.u8();
  const royaltyBps = r.u16();
  const mint = r.key();
  const creator = r.key();
  const creatorUsd = r.key();
  const name = r.text(48);
  return { royaltyBps, mint, creator, creatorUsd, name };
}

export type Offer = {
  open: boolean;
  currency: Currency;
  nft: string;
  mint: string;
  buyer: string;
  price: bigint;
  createdSlot: bigint;
  expirySlot: bigint;
};

export function decodeOffer(data: Uint8Array): Offer | null {
  if (data.length !== OFFER_SIZE || data[0] !== 4) return null;
  const r = new Reader(data);
  r.u8();
  return {
    open: r.u8() === 1,
    currency: CURRENCY_BY_CODE[r.u8()] ?? "THRU",
    nft: r.key(),
    mint: r.key(),
    buyer: r.key(),
    price: r.u64(),
    createdSlot: r.u64(),
    expirySlot: r.u64(),
  };
}

export const AUCTION_SIZE = 237;

export type Auction = {
  open: boolean;
  currency: Currency;
  stepBps: number;
  nft: string;
  mint: string;
  seller: string;
  payout: string;
  reserve: bigint;
  startSlot: bigint;
  endSlot: bigint;
  /** Empty until the first bid lands. */
  bidder: string | null;
  refund: string | null;
  bid: bigint;
  bids: bigint;
};

const EMPTY_KEY = encodeAddress(new Uint8Array(32));

export function decodeAuction(data: Uint8Array): Auction | null {
  if (data.length !== AUCTION_SIZE || data[0] !== 6) return null;
  const r = new Reader(data);
  r.u8();
  const open = r.u8() === 1;
  const currency = CURRENCY_BY_CODE[r.u8()] ?? "THRU";
  const stepBps = r.u16();
  const nft = r.key();
  const mint = r.key();
  const seller = r.key();
  const payout = r.key();
  const reserve = r.u64();
  const startSlot = r.u64();
  const endSlot = r.u64();
  const bidder = r.key();
  const refund = r.key();
  const bid = r.u64();
  const bids = r.u64();
  return {
    open,
    currency,
    stepBps,
    nft,
    mint,
    seller,
    payout,
    reserve,
    startSlot,
    endSlot,
    bidder: bid > 0n && bidder !== EMPTY_KEY ? bidder : null,
    refund: bid > 0n && refund !== EMPTY_KEY ? refund : null,
    bid,
    bids,
  };
}

/** Since 3.0 every raise clears the last bid by at least 1%, whatever the auction was created with. */
export const MIN_STEP_BPS = 100;

/** The least the next bid may be: the reserve, then the leading bid plus its step (at least one raw unit). */
export function nextBid(a: Pick<Auction, "bid" | "reserve" | "stepBps">): bigint {
  if (a.bid === 0n) return a.reserve;
  const b = BigInt(Math.max(a.stepBps, MIN_STEP_BPS));
  const step = (a.bid / 10_000n) * b + ((a.bid % 10_000n) * b) / 10_000n;
  return a.bid + (step > 0n ? step : 1n);
}

export const CLAIM_SIZE = 41;

export function decodeClaim(data: Uint8Array): { owner: string; amount: bigint } | null {
  if (data.length !== CLAIM_SIZE || data[0] !== 7) return null;
  const r = new Reader(data);
  r.u8();
  return { owner: r.key(), amount: r.u64() };
}

export function decodeVault(data: Uint8Array): { usdAccount: string } | null {
  if (data.length !== VAULT_SIZE || data[0] !== 5) return null;
  const r = new Reader(data);
  r.u8();
  return { usdAccount: r.key() };
}

export const INFO_SIZE = 450;

export type CollectionInfo = {
  /** Set by Patinaa's admin; only counts while the collection still has the name it was verified under. */
  verified: boolean;
  mint: string;
  verifiedSlot: bigint;
  verifiedName: string | null;
  about: string | null;
  website: string | null;
  x: string | null;
  discord: string | null;
};

/** Links are shown only in shapes we expect: https sites, X handles, discord invites. */
const site = (v: string | null) => (v && /^https:\/\/[^\s<>"]+$/.test(v) ? v : null);
const handle = (v: string | null) => (v && /^[A-Za-z0-9_]{1,15}$/.test(v) ? v : null);
const invite = (v: string | null) => (v && /^[A-Za-z0-9-]{2,32}$/.test(v) ? v : null);

export function decodeInfo(data: Uint8Array): CollectionInfo | null {
  if (data.length !== INFO_SIZE || data[0] !== 9) return null;
  const r = new Reader(data);
  r.u8();
  return {
    verified: r.u8() === 1,
    mint: r.key(),
    verifiedSlot: r.u64(),
    verifiedName: r.text(48),
    about: r.text(200),
    website: site(r.text(96)),
    x: handle(r.text(16)),
    discord: invite(r.text(48)),
  };
}

export const PROFILE_SIZE = 369;

export type WalletProfile = {
  owner: string;
  /** An NFT address, or null. Whether the wallet still holds it is checked when it is shown. */
  avatar: string | null;
  name: string | null;
  bio: string | null;
  website: string | null;
  x: string | null;
};

export function decodeProfile(data: Uint8Array): WalletProfile | null {
  if (data.length !== PROFILE_SIZE || data[0] !== 10) return null;
  const r = new Reader(data);
  r.u8();
  const owner = r.key();
  const avatar = r.key();
  return {
    owner,
    avatar: avatar === EMPTY_KEY ? null : avatar,
    name: r.text(32),
    bio: r.text(160),
    website: site(r.text(96)),
    x: handle(r.text(16)),
  };
}

export const COLL_OFFER_SIZE = 107;

export type CollectionOffer = {
  open: boolean;
  currency: Currency;
  mint: string;
  buyer: string;
  price: bigint;
  /** Pieces still to fill. */
  quantity: bigint;
  filled: bigint;
  createdSlot: bigint;
  expirySlot: bigint;
};

export function decodeCollectionOffer(data: Uint8Array): CollectionOffer | null {
  if (data.length !== COLL_OFFER_SIZE || data[0] !== 11) return null;
  const r = new Reader(data);
  r.u8();
  return {
    open: r.u8() === 1,
    currency: CURRENCY_BY_CODE[r.u8()] ?? "THRU",
    mint: r.key(),
    buyer: r.key(),
    price: r.u64(),
    quantity: r.u64(),
    filled: r.u64(),
    createdSlot: r.u64(),
    expirySlot: r.u64(),
  };
}

export const DROP_SIZE = 429;
export const ALLOWLIST_HEADER = 37;
export const MINT_RECEIPT_SIZE = 81;

export type Drop = {
  open: boolean;
  currency: Currency;
  /** Most pieces one wallet may mint; 0 for no limit. */
  walletLimit: number;
  mint: string;
  creator: string;
  payout: string;
  price: bigint;
  allowPrice: bigint;
  startSlot: bigint;
  /** Equal to startSlot when the drop has no allowlist phase. */
  publicSlot: bigint;
  /** 0 when the drop runs until it sells out. */
  endSlot: bigint;
  /** 0 for an open edition. */
  supply: bigint;
  minted: bigint;
  openedSlot: bigint;
  firstId: bigint;
  /** Every "{n}" becomes the piece's number in the collection. */
  uri: string;
};

export function decodeDrop(data: Uint8Array): Drop | null {
  if (data.length !== DROP_SIZE || data[0] !== 12) return null;
  const r = new Reader(data);
  r.u8();
  const open = r.u8() === 1;
  const currency = CURRENCY_BY_CODE[r.u8()] ?? "THRU";
  const walletLimit = r.u16();
  const mint = r.key();
  const creator = r.key();
  const payout = r.key();
  const [price, allowPrice, startSlot, publicSlot, endSlot, supply, minted, openedSlot, firstId] = Array.from({ length: 9 }, () => r.u64());
  const raw = r.raw(256);
  const end = raw.indexOf(0);
  const uri = new TextDecoder().decode(end === -1 ? raw : raw.subarray(0, end));
  return { open, currency, walletLimit, mint, creator, payout, price, allowPrice, startSlot, publicSlot, endSlot, supply, minted, openedSlot, firstId, uri };
}

export function decodeAllowlist(data: Uint8Array): { mint: string; addresses: string[] } | null {
  if (data.length < ALLOWLIST_HEADER || data[0] !== 13) return null;
  const r = new Reader(data);
  r.u8();
  const mint = r.key();
  const count = r.u32();
  if (data.length < ALLOWLIST_HEADER + count * 32) return null;
  return { mint, addresses: Array.from({ length: count }, () => r.key()) };
}

export function decodeMintReceipt(data: Uint8Array): { mint: string; buyer: string; openedSlot: bigint; count: bigint } | null {
  if (data.length !== MINT_RECEIPT_SIZE || data[0] !== 14) return null;
  const r = new Reader(data);
  r.u8();
  return { mint: r.key(), buyer: r.key(), openedSlot: r.u64(), count: r.u64() };
}

/** The piece's metadata URI as the drop will write it. */
export const dropUri = (template: string, number: bigint) => template.replaceAll("{n}", number.toString());
