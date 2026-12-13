import { createInitializeAccountInstruction, deriveTokenAccountAddress, parseTokenAccountData } from "@thru/programs/token";
import { isThruRateLimitError } from "@thru/sdk";
import type { Thru } from "@thru/sdk/client";
import { decodeAddress, encodeAddress } from "@thru/sdk/helpers";

import {
  decodeAllowlist,
  decodeAuction,
  decodeClaim,
  decodeCollection,
  decodeCollectionOffer,
  decodeInfo,
  decodeProfile,
  decodeConfig,
  decodeDrop,
  decodeListing,
  decodeMintReceipt,
  decodeNft,
  decodeNftMint,
  type Auction,
  type CollectionInfo,
  type CollectionOffer,
  type Drop,
  type Listing,
  type WalletProfile,
} from "@/chain/accounts";
import { fromRaw } from "@/chain/amount";
import {
  allowlistAddress,
  auctionAddress,
  claimAddress,
  collectionOfferAddress,
  collectionProfileAddress,
  dropAddress,
  infoAddress,
  listingAddress,
  marketConfigAddress,
  mintReceiptAddress,
  nftAddress,
  profileAddress,
  vaultAddress,
} from "@/chain/addresses";
import {
  ALLOWLIST_CHUNK,
  acceptCollectionOfferIx,
  bidIx,
  buyIx,
  cancelAuctionIx,
  cancelCollectionOfferIx,
  cancelIx,
  closeDropIx,
  createAuctionIx,
  listIx,
  makeCollectionOfferIx,
  mintDropIx,
  repriceIx,
  setAllowlistIx,
  setDropIx,
  setCollectionIx,
  setInfoIx,
  setProfileIx,
  setVerifiedIx,
  settleAuctionIx,
  withdrawClaimIx,
  type DropTerms,
  type InfoFields,
  type ProfileFields,
} from "@/chain/instructions";
import { PROGRAM, type Currency } from "@/chain/network";
import type { WalletCall } from "./submit";

export type TradeConfig = { feeBps: number; treasury: string; treasuryUsd: string; usdMint: string };
export type TradeRoyalty = { bps: number; creator: string; creatorUsd: string } | null;
export type PieceRef = { address: string; mint: string; name: string };

// Control characters, zero-width marks and bidirectional overrides.
const HIDDEN = new RegExp("[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]", "g");

/**
 * Piece names come from metadata anyone can write, and they end up in the
 * wallet's approval prompt. Strip control and direction-override characters,
 * cap the length and quote it, so a name cannot pass itself off as prompt text.
 */
export function quoted(name: string) {
  const clean = name.replace(HIDDEN, "").trim();
  return `“${clean.length > 40 ? `${clean.slice(0, 39)}…` : clean || "Untitled"}”`;
}

/** Where a sale's royalty goes; any account works when the collection has none. */
export const royaltyTarget = (royalty: TradeRoyalty, currency: Currency, fallback: string) =>
  royalty && royalty.bps ? (currency === "THRU" ? royalty.creator : royalty.creatorUsd) : fallback;

/**
 * Proof that an account does not exist yet. The network only accepts it for a
 * few seconds, so calls fetch it inside `build`, right before signing.
 */
export async function creationProof(thru: Thru, address: string) {
  return (await thru.proofs.generate({ address, proofType: 1 })).proof;
}

/** THRU leaves a wallet through whichever program owns it. */
export async function nativePayProgram(thru: Thru, owner: string) {
  const acc = await thru.accounts.get(owner);
  return acc.meta?.owner?.toThruFmt() === PROGRAM.eoa ? PROGRAM.eoa : PROGRAM.wallet;
}

async function data(thru: Thru, address: string) {
  try {
    return (await thru.accounts.get(address)).data?.data ?? null;
  } catch {
    return null;
  }
}

/**
 * Whether an account exists, for deciding if a call must create it. Only a
 * "not found" answer means no; a read that keeps failing throws, since
 * guessing wrong either way makes the transaction fail on chain.
 */
async function accountExists(thru: Thru, address: string): Promise<boolean> {
  for (let i = 0; ; i++) {
    try {
      await thru.accounts.get(address);
      return true;
    } catch (err) {
      if (/not.found/i.test(String(err))) return false;
      if (!isThruRateLimitError(err) || i >= 2) throw new Error("Could not reach Thru to check an account. Try again in a moment.");
      await new Promise((r) => setTimeout(r, 700 * (i + 1)));
    }
  }
}

export async function readConfig(thru: Thru): Promise<TradeConfig | null> {
  const bytes = await data(thru, marketConfigAddress());
  const c = bytes && decodeConfig(bytes);
  return c ? { feeBps: c.feeBps, treasury: c.treasury, treasuryUsd: c.treasuryUsd, usdMint: c.usdMint } : null;
}

export async function readListing(thru: Thru, nft: string): Promise<Listing | null> {
  const bytes = await data(thru, listingAddress(nft));
  return bytes ? decodeListing(bytes) : null;
}

export async function readRoyalty(thru: Thru, mint: string): Promise<TradeRoyalty> {
  const bytes = await data(thru, collectionProfileAddress(mint));
  const p = bytes && decodeCollection(bytes);
  return p ? { bps: p.royaltyBps, creator: p.creator, creatorUsd: p.creatorUsd } : null;
}

export async function buyCall(
  thru: Thru,
  buyer: string,
  piece: PieceRef,
  listing: { payout: string; price: bigint; currency: Currency },
  market: TradeConfig,
  royalty: TradeRoyalty,
  usdAccount: string | null,
): Promise<WalletCall> {
  const usdPay = listing.currency === "THRUSD";
  const payProgram = usdPay ? PROGRAM.token : await nativePayProgram(thru, buyer);
  const payFrom = usdPay ? (usdAccount ?? "") : buyer;
  const treasury = usdPay ? market.treasuryUsd : market.treasury;
  const royaltyTo = royaltyTarget(royalty, listing.currency, treasury);
  const escrow = listingAddress(piece.address);
  const profile = collectionProfileAddress(piece.mint);
  const config = marketConfigAddress();

  return {
    program: PROGRAM.market,
    readWrite: [escrow, piece.address, piece.mint, buyer, payFrom, listing.payout, treasury, royaltyTo],
    readOnly: [config, PROGRAM.nft, payProgram, profile],
    label: `Buy ${quoted(piece.name)} for ${fromRaw(listing.price, listing.currency)} ${listing.currency}`,
    build: (at) =>
      buyIx(at, {
        currency: listing.currency,
        config,
        listing: escrow,
        nft: piece.address,
        mint: piece.mint,
        buyer,
        payFrom,
        payout: listing.payout,
        treasury,
        payProgram,
        collection: profile,
        royalty: royaltyTo,
        price: listing.price,
      }),
  };
}

export async function listCall(
  thru: Thru,
  piece: PieceRef,
  price: bigint,
  currency: Currency,
  payout: string,
  expirySlot = 0n,
): Promise<WalletCall> {
  const listing = listingAddress(piece.address);
  const config = marketConfigAddress();
  const exists = await accountExists(thru, listing);
  return {
    program: PROGRAM.market,
    readWrite: [listing, piece.address, piece.mint],
    readOnly: [config, PROGRAM.nft, payout],
    stateUnits: exists ? 0 : 1,
    label: `List ${quoted(piece.name)} for ${fromRaw(price, currency)} ${currency}`,
    build: async (at) =>
      listIx(at, {
        currency,
        config,
        listing,
        nft: piece.address,
        mint: piece.mint,
        payout,
        price,
        expirySlot,
        proof: exists ? undefined : await creationProof(thru, listing),
      }),
  };
}

export function repriceCall(piece: PieceRef, price: bigint, currency: Currency, payout: string, expirySlot = 0n): WalletCall {
  const listing = listingAddress(piece.address);
  const config = marketConfigAddress();
  return {
    program: PROGRAM.market,
    readWrite: [listing],
    readOnly: [config, payout],
    label: `Change the price of ${quoted(piece.name)} to ${fromRaw(price, currency)} ${currency}`,
    build: (at) => repriceIx(at, { currency, config, listing, payout, price, expirySlot }),
  };
}

export async function readAuction(thru: Thru, nft: string): Promise<Auction | null> {
  const bytes = await data(thru, auctionAddress(nft));
  return bytes ? decodeAuction(bytes) : null;
}

export type Vault = { address: string; usdAccount: string };

const escrowOf = (vault: Vault, currency: Currency) => (currency === "THRU" ? vault.address : vault.usdAccount);

export type AuctionTerms = { currency: Currency; reserve: bigint; stepBps: number; durationSlots: bigint; payout: string };

export async function auctionCall(thru: Thru, piece: PieceRef, terms: AuctionTerms): Promise<WalletCall> {
  const auction = auctionAddress(piece.address);
  const config = marketConfigAddress();
  const exists = await accountExists(thru, auction);
  return {
    program: PROGRAM.market,
    readWrite: [auction, piece.address, piece.mint],
    readOnly: [config, PROGRAM.nft, terms.payout],
    stateUnits: exists ? 0 : 1,
    label: `Auction ${quoted(piece.name)} from ${fromRaw(terms.reserve, terms.currency)} ${terms.currency}`,
    build: async (at) =>
      createAuctionIx(at, {
        currency: terms.currency,
        config,
        auction,
        nft: piece.address,
        mint: piece.mint,
        payout: terms.payout,
        reserve: terms.reserve,
        stepBps: terms.stepBps,
        durationSlots: terms.durationSlots,
        proof: exists ? undefined : await creationProof(thru, auction),
      }),
  };
}

async function live(thru: Thru, address: string) {
  try {
    return await thru.accounts.get(address);
  } catch {
    return null;
  }
}

/** THRU can land here: a live EOA, or an account marked as taking native transfers. */
export async function receivesNative(thru: Thru, address: string) {
  const acc = await live(thru, address);
  const flags = acc?.meta?.flags;
  if (!acc || !flags || flags.isDeleted || flags.isCompressed) return false;
  return acc.meta?.owner?.toThruFmt() === PROGRAM.eoa || flags.isNativeReceiver;
}

/**
 * A THRUSD account `owner` holds on the market's mint: `hint` if it is still
 * theirs, otherwise their canonical one, which may need opening first. The
 * program accepts any of an owner's accounts, so a closed one blocks nothing.
 */
export async function usdAccountOf(thru: Thru, owner: string, mint: string, hint?: string | null) {
  if (hint) {
    const acc = await live(thru, hint);
    try {
      const t = acc && parseTokenAccountData(acc);
      if (t && t.owner === owner && t.mint === mint) return { address: hint, exists: true };
    } catch {}
  }
  const address = deriveTokenAccountAddress(thru, owner, mint, PROGRAM.token).address;
  return { address, exists: await accountExists(thru, address) };
}

/** Accounts someone has to open (anyone may, for any owner) before `call` can run. */
export type Plan = { opens: { owner: string; account: string }[]; call: WalletCall };

/** Opens a THRUSD account for `owner`, who need not be the one paying for it. */
export function openUsdAccountCall(thru: Thru, owner: string, mint: string, account: string): WalletCall {
  return {
    program: PROGRAM.token,
    readWrite: [account],
    readOnly: [mint, owner],
    stateUnits: 1,
    label: "Open a THRUSD account",
    build: async (at) =>
      createInitializeAccountInstruction({
        tokenAccountBytes: decodeAddress(account),
        mintAccountBytes: decodeAddress(mint),
        ownerAccountBytes: decodeAddress(owner),
        seedBytes: new Uint8Array(32),
        stateProof: await creationProof(thru, account),
      })({ getAccountIndex: (bytes: Uint8Array) => at(encodeAddress(bytes)) }),
  };
}

/** Where THRU for `owner` goes: their account if it takes transfers, else their claim. */
async function claimFor(thru: Thru, owner: string, currency: Currency) {
  const claim = claimAddress(owner);
  if (currency !== "THRU" || (await receivesNative(thru, owner))) return { claim, create: false };
  return { claim, create: !(await accountExists(thru, claim)) };
}

/** The leader's refund rides along so the program can hand it back in the same transaction. */
export async function bidPlan(
  thru: Thru,
  bidder: string,
  piece: PieceRef,
  auction: Pick<Auction, "currency" | "bidder" | "refund">,
  amount: bigint,
  vault: Vault,
  market: Pick<TradeConfig, "usdMint">,
  usdAccount: string | null,
): Promise<Plan> {
  const usdPay = auction.currency === "THRUSD";
  const payProgram = usdPay ? PROGRAM.token : await nativePayProgram(thru, bidder);
  const payFrom = usdPay ? (usdAccount ?? "") : bidder;
  const escrow = escrowOf(vault, auction.currency);
  const address = auctionAddress(piece.address);
  const config = marketConfigAddress();
  const opens: Plan["opens"] = [];

  let prevRefund = payFrom;
  let claim = { claim: claimAddress(bidder), create: false };
  if (auction.bidder) {
    if (usdPay) {
      const back = await usdAccountOf(thru, auction.bidder, market.usdMint, auction.refund);
      if (!back.exists) opens.push({ owner: auction.bidder, account: back.address });
      prevRefund = back.address;
    } else {
      prevRefund = auction.bidder;
    }
    claim = await claimFor(thru, auction.bidder, auction.currency);
  }

  return {
    opens,
    call: {
      program: PROGRAM.market,
      readWrite: [address, bidder, payFrom, vault.address, escrow, prevRefund, claim.claim],
      readOnly: [config, payProgram, PROGRAM.token],
      stateUnits: claim.create ? 1 : 0,
      label: `Bid ${fromRaw(amount, auction.currency)} ${auction.currency} on ${quoted(piece.name)}`,
      build: async (at) =>
        bidIx(at, {
          config,
          auction: address,
          bidder,
          payFrom,
          payProgram,
          vault: vault.address,
          escrow,
          prevRefund,
          claim: claim.claim,
          amount,
          proof: claim.create ? await creationProof(thru, claim.claim) : undefined,
        }),
    },
  };
}

/**
 * Anyone can close an auction once bidding is over. With no bids the piece
 * goes home; if the collection's authority took the piece out meanwhile, the
 * winner is refunded instead.
 */
export async function settlePlan(
  thru: Thru,
  piece: PieceRef,
  auction: Pick<Auction, "currency" | "seller" | "payout" | "bidder" | "refund">,
  market: TradeConfig,
  royalty: TradeRoyalty,
  vault: Vault,
): Promise<Plan> {
  const address = auctionAddress(piece.address);
  const nftBytes = (await live(thru, piece.address))?.data?.data;
  const held = Boolean(nftBytes && decodeNft(nftBytes)?.owner === address);
  const usd = auction.currency === "THRUSD";
  const treasury = usd ? market.treasuryUsd : market.treasury;
  const opens: Plan["opens"] = [];

  const payee = auction.bidder && !held ? auction.bidder : auction.seller;
  let payout = auction.payout;
  if (auction.bidder) {
    if (usd) {
      const to = await usdAccountOf(thru, payee, market.usdMint, payee === auction.seller ? auction.payout : auction.refund);
      if (!to.exists) opens.push({ owner: payee, account: to.address });
      payout = to.address;
    } else {
      payout = payee;
    }
  }

  let royaltyTo = treasury;
  if (auction.bidder && held && royalty?.bps) {
    if (usd) {
      const to = await usdAccountOf(thru, royalty.creator, market.usdMint, royalty.creatorUsd);
      if (!to.exists) opens.push({ owner: royalty.creator, account: to.address });
      royaltyTo = to.address;
    } else {
      royaltyTo = royalty.creator;
    }
  }

  const claim = auction.bidder ? await claimFor(thru, payee, auction.currency) : { claim: claimAddress(payee), create: false };
  const recipient = auction.bidder ?? auction.seller;
  const escrow = escrowOf(vault, auction.currency);
  const profile = collectionProfileAddress(piece.mint);
  const config = marketConfigAddress();

  return {
    opens,
    call: {
      program: PROGRAM.market,
      readWrite: [address, piece.address, piece.mint, recipient, vault.address, escrow, payout, treasury, royaltyTo, claim.claim],
      readOnly: [config, PROGRAM.nft, PROGRAM.token, profile],
      stateUnits: claim.create ? 1 : 0,
      label: !auction.bidder
        ? `Return ${quoted(piece.name)} to its seller`
        : held
          ? `Settle the auction of ${quoted(piece.name)}`
          : `Refund the winning bid on ${quoted(piece.name)}`,
      build: async (at) =>
        settleAuctionIx(at, {
          config,
          auction: address,
          nft: piece.address,
          mint: piece.mint,
          recipient,
          vault: vault.address,
          escrow,
          payout,
          treasury,
          collection: profile,
          royalty: royaltyTo,
          claim: claim.claim,
          proof: claim.create ? await creationProof(thru, claim.claim) : undefined,
        }),
    },
  };
}

export async function readClaim(thru: Thru, owner: string) {
  const bytes = await data(thru, claimAddress(owner));
  return bytes ? decodeClaim(bytes) : null;
}

export function withdrawClaimCall(owner: string, amount: bigint): WalletCall {
  const claim = claimAddress(owner);
  return {
    program: PROGRAM.market,
    readWrite: [claim, vaultAddress(), owner],
    label: `Withdraw ${fromRaw(amount, "THRU")} THRU the market held for you`,
    build: (at) => withdrawClaimIx(at, { claim, vault: vaultAddress(), to: owner }),
  };
}

export function cancelAuctionCall(seller: string, piece: PieceRef): WalletCall {
  const auction = auctionAddress(piece.address);
  return {
    program: PROGRAM.market,
    readWrite: [auction, piece.address, piece.mint, seller],
    readOnly: [PROGRAM.nft],
    label: `Call off the auction of ${quoted(piece.name)}`,
    build: (at) => cancelAuctionIx(at, { auction, nft: piece.address, mint: piece.mint, seller }),
  };
}

export function withdrawCall(seller: string, piece: PieceRef): WalletCall {
  const listing = listingAddress(piece.address);
  return {
    program: PROGRAM.market,
    readWrite: [listing, piece.address, piece.mint, seller],
    readOnly: [PROGRAM.nft],
    label: `Withdraw ${quoted(piece.name)}`,
    build: (at) => cancelIx(at, { listing, nft: piece.address, mint: piece.mint, seller }),
  };
}

/* ---- 3.0: collection info, verification, profiles, collection offers ---- */

export async function readInfo(thru: Thru, mint: string): Promise<CollectionInfo | null> {
  const bytes = await data(thru, infoAddress(mint));
  return bytes ? decodeInfo(bytes) : null;
}

export async function readProfile(thru: Thru, owner: string): Promise<WalletProfile | null> {
  const bytes = await data(thru, profileAddress(owner));
  return bytes ? decodeProfile(bytes) : null;
}

export async function readCollectionOffer(thru: Thru, mint: string, buyer: string): Promise<CollectionOffer | null> {
  const bytes = await data(thru, collectionOfferAddress(mint, buyer));
  return bytes ? decodeCollectionOffer(bytes) : null;
}

/** The collection's description and links, signed by its mint authority. */
/** Names a collection and sets its creator earnings (set_collection). */
export async function collectionCall(
  thru: Thru,
  p: { mint: string; creator: string; usdAccount: string; royaltyBps: number; name: string },
): Promise<WalletCall> {
  const profile = collectionProfileAddress(p.mint);
  const exists = await accountExists(thru, profile);
  const config = marketConfigAddress();
  return {
    program: PROGRAM.market,
    readWrite: [profile],
    // While a drop holds the mint authority, the program accepts the creator it records.
    readOnly: [config, p.mint, p.usdAccount, dropAddress(p.mint)],
    stateUnits: exists ? 0 : 1,
    label: `Set ${p.royaltyBps / 100}% creator earnings on ${quoted(p.name || "collection")}`,
    build: async (at) =>
      setCollectionIx(at, {
        config,
        collection: profile,
        mint: p.mint,
        creatorUsd: p.usdAccount,
        royaltyBps: p.royaltyBps,
        creator: p.creator,
        name: p.name,
        proof: exists ? undefined : await creationProof(thru, profile),
      }),
  };
}

export async function infoCall(thru: Thru, mint: string, name: string, fields: InfoFields): Promise<WalletCall> {
  const info = infoAddress(mint);
  const exists = await accountExists(thru, info);
  return {
    program: PROGRAM.market,
    readWrite: [info],
    readOnly: [mint, dropAddress(mint)],
    stateUnits: exists ? 0 : 1,
    label: `Update the details of ${quoted(name)}`,
    build: async (at) => setInfoIx(at, { ...fields, info, mint, proof: exists ? undefined : await creationProof(thru, info) }),
  };
}

/** Config admin only. */
export async function verifyCall(thru: Thru, mint: string, verified: boolean): Promise<WalletCall> {
  const info = infoAddress(mint);
  const config = marketConfigAddress();
  const exists = await accountExists(thru, info);
  return {
    program: PROGRAM.market,
    readWrite: [info],
    readOnly: [config, mint, collectionProfileAddress(mint)],
    stateUnits: exists ? 0 : 1,
    label: verified ? "Verify collection" : "Remove verification",
    build: async (at) =>
      setVerifiedIx(at, {
        verified,
        config,
        info,
        mint,
        collection: collectionProfileAddress(mint),
        proof: exists ? undefined : await creationProof(thru, info),
      }),
  };
}

export async function profileCall(thru: Thru, owner: string, fields: ProfileFields): Promise<WalletCall> {
  const profile = profileAddress(owner);
  const exists = await accountExists(thru, profile);
  return {
    program: PROGRAM.market,
    readWrite: [profile],
    readOnly: [owner],
    stateUnits: exists ? 0 : 1,
    label: "Update your Patinaa profile",
    build: async (at) => setProfileIx(at, { ...fields, profile, owner, proof: exists ? undefined : await creationProof(thru, profile) }),
  };
}

export type CollectionOfferTerms = { currency: Currency; price: bigint; quantity: bigint; expirySlot: bigint };

/** Puts price × quantity into the vault; payFrom is the buyer for THRU, their THRUSD account otherwise. */
export async function collectionOfferCall(
  thru: Thru,
  buyer: string,
  collection: { mint: string; name: string },
  terms: CollectionOfferTerms,
  vault: Vault,
  usdAccount: string | null,
): Promise<WalletCall> {
  const offer = collectionOfferAddress(collection.mint, buyer);
  const config = marketConfigAddress();
  const exists = await accountExists(thru, offer);
  const usdPay = terms.currency === "THRUSD";
  const payFrom = usdPay ? (usdAccount ?? "") : buyer;
  const payProgram = usdPay ? PROGRAM.token : await nativePayProgram(thru, buyer);
  const escrow = escrowOf(vault, terms.currency);
  const each = `${fromRaw(terms.price, terms.currency)} ${terms.currency}`;
  return {
    program: PROGRAM.market,
    readWrite: [offer, payFrom, escrow, vault.address],
    readOnly: [config, collection.mint, payProgram],
    stateUnits: exists ? 0 : 1,
    label:
      terms.quantity > 1n
        ? `Offer ${each} each for up to ${terms.quantity} items from ${quoted(collection.name)}`
        : `Offer ${each} for any item from ${quoted(collection.name)}`,
    build: async (at) =>
      makeCollectionOfferIx(at, {
        currency: terms.currency,
        config,
        offer,
        mint: collection.mint,
        buyer,
        payFrom,
        payProgram,
        vault: vault.address,
        escrow,
        price: terms.price,
        quantity: terms.quantity,
        expirySlot: terms.expirySlot,
        proof: exists ? undefined : await creationProof(thru, offer),
      }),
  };
}

/** refund is the buyer for THRU, any THRUSD account they own otherwise. Anyone may sweep an expired offer. */
export function cancelCollectionOfferCall(offer: { address: string; currency: Currency }, collectionName: string, vault: Vault, refund: string): WalletCall {
  const config = marketConfigAddress();
  const escrow = escrowOf(vault, offer.currency);
  return {
    program: PROGRAM.market,
    readWrite: [offer.address, vault.address, escrow, refund],
    readOnly: [config, PROGRAM.token],
    label: `Cancel your collection offer on ${quoted(collectionName)}`,
    build: (at) => cancelCollectionOfferIx(at, { config, offer: offer.address, vault: vault.address, escrow, refund }),
  };
}

/** Sells one piece into a collection offer. payout is the seller for THRU, their THRUSD account otherwise. */
export function acceptCollectionOfferCall(
  seller: string,
  piece: PieceRef,
  offer: { address: string; buyer: string; price: bigint; currency: Currency },
  listed: boolean,
  market: TradeConfig,
  royalty: TradeRoyalty,
  vault: Vault,
  payout: string,
): WalletCall {
  const config = marketConfigAddress();
  const treasury = offer.currency === "THRUSD" ? market.treasuryUsd : market.treasury;
  const royaltyTo = royaltyTarget(royalty, offer.currency, treasury);
  const listingRef = listed ? listingAddress(piece.address) : seller;
  const escrow = escrowOf(vault, offer.currency);
  const profile = collectionProfileAddress(piece.mint);
  return {
    program: PROGRAM.market,
    readWrite: [offer.address, piece.address, piece.mint, seller, listingRef, offer.buyer, vault.address, escrow, payout, treasury, royaltyTo],
    readOnly: [config, PROGRAM.nft, PROGRAM.token, profile],
    label: `Sell ${quoted(piece.name)} for ${fromRaw(offer.price, offer.currency)} ${offer.currency}`,
    build: (at) =>
      acceptCollectionOfferIx(at, {
        config,
        offer: offer.address,
        nft: piece.address,
        mint: piece.mint,
        seller,
        listing: listingRef,
        buyer: offer.buyer,
        vault: vault.address,
        escrow,
        payout,
        treasury,
        collection: profile,
        royalty: royaltyTo,
        price: offer.price,
      }),
  };
}

export async function readDrop(thru: Thru, mint: string): Promise<Drop | null> {
  const bytes = await data(thru, dropAddress(mint));
  return bytes ? decodeDrop(bytes) : null;
}

export async function readAllowlist(thru: Thru, mint: string): Promise<string[]> {
  const bytes = await data(thru, allowlistAddress(mint));
  return (bytes && decodeAllowlist(bytes)?.addresses) || [];
}

/**
 * Opens a drop, or changes one nobody has minted from yet. Opening hands the
 * collection's mint authority to the drop account until the drop closes.
 * payout is the creator for THRU, a THRUSD account they own otherwise.
 */
export async function dropCall(thru: Thru, collection: { mint: string; name: string }, terms: DropTerms, payout: string): Promise<WalletCall> {
  const drop = dropAddress(collection.mint);
  const config = marketConfigAddress();
  const profile = collectionProfileAddress(collection.mint);
  const current = await readDrop(thru, collection.mint);
  const exists = await accountExists(thru, drop);
  return {
    program: PROGRAM.market,
    readWrite: [drop, collection.mint],
    readOnly: [config, PROGRAM.nft, profile, payout],
    stateUnits: exists ? 0 : 1,
    label: current?.open ? `Update the drop for ${quoted(collection.name)}` : `Open a drop for ${quoted(collection.name)}`,
    build: async (at) =>
      setDropIx(at, {
        ...terms,
        config,
        drop,
        mint: collection.mint,
        collection: profile,
        payout,
        proof: exists ? undefined : await creationProof(thru, drop),
      }),
  };
}

/** Ends the drop and gives the mint authority back to the creator. */
export function closeDropCall(collection: { mint: string; name: string }): WalletCall {
  const drop = dropAddress(collection.mint);
  return {
    program: PROGRAM.market,
    readWrite: [drop, collection.mint],
    readOnly: [PROGRAM.nft],
    label: `End the drop for ${quoted(collection.name)}`,
    build: (at) => closeDropIx(at, { drop, mint: collection.mint }),
  };
}

/** The allowlist in chunks, one call each; the first opens the list if it is new. */
export async function allowlistCalls(thru: Thru, mint: string, addresses: string[]): Promise<WalletCall[]> {
  const drop = dropAddress(mint);
  const allowlist = allowlistAddress(mint);
  const exists = await accountExists(thru, allowlist);
  const chunks: string[][] = [];
  for (let i = 0; i < addresses.length; i += ALLOWLIST_CHUNK) chunks.push(addresses.slice(i, i + ALLOWLIST_CHUNK));
  if (!chunks.length) chunks.push([]);
  return chunks.map((chunk, i) => {
    const create = i === 0 && !exists;
    return {
      program: PROGRAM.market,
      readWrite: [allowlist],
      readOnly: [drop],
      stateUnits: create ? 1 : 0,
      label: chunks.length > 1 ? `Save the allowlist (${i + 1} of ${chunks.length})` : "Save the allowlist",
      build: async (at) =>
        setAllowlistIx(at, {
          drop,
          allowlist,
          total: addresses.length,
          offset: i * ALLOWLIST_CHUNK,
          addresses: chunk,
          proof: create ? await creationProof(thru, allowlist) : undefined,
        }),
    };
  });
}

export type MintPhase = "allowlist" | "public";

/**
 * Mints the collection's next piece to `buyer`. The piece's address depends on
 * how many came before it, so build this right before sending; if someone
 * mints first, the call fails and a fresh one picks the next number. The call
 * carries the drop's opened_slot, so it only goes through on the terms in `drop`.
 */
export async function mintCall(
  thru: Thru,
  buyer: string,
  drop: Drop & { name: string },
  phase: MintPhase,
  market: TradeConfig,
  usdAccount: string | null,
  allowPos = 0,
): Promise<WalletCall> {
  const mintBytes = await data(thru, drop.mint);
  const state = mintBytes && decodeNftMint(mintBytes);
  if (!state) throw new Error("Could not read the collection.");
  const nft = nftAddress(drop.mint, state.nextId);

  const price = phase === "allowlist" ? drop.allowPrice : drop.price;
  // A free mint moves no money, so it needs no THRUSD account even in a dollar drop.
  const usdPay = drop.currency === "THRUSD" && price > 0n;
  if (usdPay && !usdAccount) throw new Error("Open a THRUSD account first.");
  const payProgram = usdPay ? PROGRAM.token : await nativePayProgram(thru, buyer);
  const payFrom = usdPay ? usdAccount! : buyer;
  const treasury = drop.currency === "THRUSD" ? market.treasuryUsd : market.treasury;
  const config = marketConfigAddress();
  const dropAcc = dropAddress(drop.mint);
  const allowlist = allowlistAddress(drop.mint);
  const receipt = mintReceiptAddress(drop.mint, buyer);
  const counted = drop.walletLimit > 0;
  const newReceipt = counted && !(await accountExists(thru, receipt));

  return {
    program: PROGRAM.market,
    readWrite: [dropAcc, drop.mint, nft, buyer, payFrom, drop.payout, treasury, ...(counted ? [receipt] : [])],
    readOnly: [config, PROGRAM.nft, payProgram, allowlist, ...(counted ? [] : [receipt])],
    stateUnits: newReceipt ? 2 : 1,
    label: price ? `Mint from ${quoted(drop.name)} for ${fromRaw(price, drop.currency)} ${drop.currency}` : `Mint from ${quoted(drop.name)} for free`,
    build: async (at) =>
      mintDropIx(at, {
        currency: drop.currency,
        config,
        drop: dropAcc,
        mint: drop.mint,
        nft,
        buyer,
        payFrom,
        payProgram,
        payout: drop.payout,
        treasury,
        allowlist,
        receipt,
        allowPos,
        price,
        openedSlot: drop.openedSlot,
        nftProof: await creationProof(thru, nft),
        receiptProof: newReceipt ? await creationProof(thru, receipt) : undefined,
      }),
  };
}

/** How many pieces `buyer` has minted from the drop opened at `openedSlot`. */
export async function mintedBy(thru: Thru, mint: string, buyer: string, openedSlot: bigint) {
  const bytes = await data(thru, mintReceiptAddress(mint, buyer));
  const r = bytes && decodeMintReceipt(bytes);
  return r && r.openedSlot === openedSlot ? Number(r.count) : 0;
}
