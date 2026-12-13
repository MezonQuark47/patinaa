import { deriveAddress, deriveProgramAddress } from "@thru/sdk";
import { decodeAddress } from "@thru/sdk/helpers";

import { PROGRAM } from "./network";

export function seed32(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length > 32) throw new Error("Seed is longer than 32 bytes");
  const out = new Uint8Array(32);
  out.set(bytes);
  return out;
}

function u64le(value: bigint): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, value, true);
  return out;
}

const pda = (program: string, seed: Uint8Array) =>
  deriveProgramAddress({ programAddress: program, seed }).address;

export const CONFIG_SEED = seed32("patina.config");

export const marketConfigAddress = () => pda(PROGRAM.market, CONFIG_SEED);

/** One listing account per NFT, seeded with the NFT account's own address. */
export const listingAddress = (nft: string) => pda(PROGRAM.market, decodeAddress(nft));

/** The NFT program places token #id of a collection at sha256(mint || id_le). */
export function nftAddress(mint: string, id: bigint): string {
  const seed = deriveAddress([decodeAddress(mint), u64le(id)]).bytes;
  return pda(PROGRAM.nft, seed);
}

export const nftMintAddress = (seed: Uint8Array) => pda(PROGRAM.nft, seed);

const text = (s: string) => new TextEncoder().encode(s);

/** Royalty and display name for a collection, set by its mint authority. */
export const collectionProfileAddress = (mint: string) =>
  pda(PROGRAM.market, deriveAddress([text("patina.collection"), decodeAddress(mint)]).bytes);

/** One offer per buyer per piece; the same account is reused after it closes. */
export const offerAddress = (nft: string, buyer: string) =>
  pda(PROGRAM.market, deriveAddress([text("patina.offer"), decodeAddress(nft), decodeAddress(buyer)]).bytes);

/** One auction account per piece; the same account is reused after it settles. */
export const auctionAddress = (nft: string) =>
  pda(PROGRAM.market, deriveAddress([text("patina.auction"), decodeAddress(nft)]).bytes);

/** THRU the vault holds for one owner when it could not hand it straight back. */
export const claimAddress = (owner: string) =>
  pda(PROGRAM.market, deriveAddress([text("patina.claim"), decodeAddress(owner)]).bytes);

/** What a collection says about itself, and whether Patinaa has verified it. */
export const infoAddress = (mint: string) => pda(PROGRAM.market, deriveAddress([text("patina.info"), decodeAddress(mint)]).bytes);

/** A wallet's public profile. */
export const profileAddress = (owner: string) => pda(PROGRAM.market, deriveAddress([text("patina.profile"), decodeAddress(owner)]).bytes);

/** One collection offer per buyer per collection; reused after it closes. */
export const collectionOfferAddress = (mint: string, buyer: string) =>
  pda(PROGRAM.market, deriveAddress([text("patina.coffer"), decodeAddress(mint), decodeAddress(buyer)]).bytes);

export const VAULT_SEED = seed32("patina.vault");
export const vaultAddress = () => pda(PROGRAM.market, VAULT_SEED);

/** A collection's drop; while it is open it holds the collection's mint authority. */
export const dropAddress = (mint: string) => pda(PROGRAM.market, deriveAddress([text("patina.drop"), decodeAddress(mint)]).bytes);

/** Wallets that may mint during a drop's allowlist phase. */
export const allowlistAddress = (mint: string) => pda(PROGRAM.market, deriveAddress([text("patina.allow"), decodeAddress(mint)]).bytes);

/** How many pieces a wallet has minted from a collection's current drop. */
export const mintReceiptAddress = (mint: string, buyer: string) =>
  pda(PROGRAM.market, deriveAddress([text("patina.minted"), decodeAddress(mint), decodeAddress(buyer)]).bytes);
