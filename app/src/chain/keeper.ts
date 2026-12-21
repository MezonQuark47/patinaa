/**
 * Settles auctions once their bidding has closed, and closes drops that have
 * ended or sold out so the mint key goes back to their creators. Both are open
 * to anyone, so this only needs a key that can pay for the transactions; set
 * PATINA_KEEPER_KEY (hex private key) to turn it on.
 *
 * Imported only from instrumentation and scripts, never from the browser. It
 * stays clear of the "server-only" cache module so instrumentation can load it.
 */
import { deriveTokenAccountAddress } from "@thru/programs/token";
import { Filter, FilterParamValue, PageRequest, isThruRateLimitError } from "@thru/sdk";
import { createThruClient } from "@thru/sdk/client";
import { decodeAddress, encodeAddress, encodeSignature } from "@thru/sdk/helpers";

import type { WalletCall } from "../wallet/submit";
import { closeDropCall, openUsdAccountCall, readConfig, readRoyalty, settlePlan } from "../wallet/trade";
import { AUCTION_SIZE, DROP_SIZE, decodeAuction, decodeDrop } from "./accounts";
import { vaultAddress } from "./addresses";
import { PROGRAM, RPC_URL } from "./network";

type Signer = { address: string; privateKey: Uint8Array };
type Keeper = { timer: ReturnType<typeof setInterval> | null; busy: boolean; failures: Map<string, number> };

const EVERY_MS = 20_000;
/**
 * Settling costs the keeper a transaction each, and opening an auction is
 * cheap, so it only settles auctions that hold someone's bid (a seller can
 * take back an unsold piece themselves) and only so many per pass.
 */
const PER_PASS = 10;
/** An auction that keeps failing to settle is left alone after this many tries, until the process restarts. */
const GIVE_UP = 5;

const thru = createThruClient({ baseUrl: RPC_URL, apiKey: process.env.THRU_API_KEY });
const keeper: Keeper = ((globalThis as { __patinaKeeper?: Keeper }).__patinaKeeper ??= {
  timer: null,
  busy: false,
  failures: new Map(),
});

async function signer(): Promise<Signer | null> {
  const hex = process.env.PATINA_KEEPER_KEY?.trim();
  if (!hex || !/^[0-9a-f]{64}$/i.test(hex)) return null;
  const privateKey = new Uint8Array(Buffer.from(hex, "hex"));
  return { address: encodeAddress(await thru.keys.fromPrivateKey(privateKey)), privateKey };
}

/** The keeper's address, or null when PATINA_KEEPER_KEY is missing or not a 64-character hex key. */
export async function keeperAddress(): Promise<string | null> {
  return (await signer())?.address ?? null;
}

/**
 * The node's first page of market accounts of one size. Thru's test robot has
 * filled that page with its own auctions, so a caller that knows where the real
 * accounts are (the site's own lists do) passes them in instead.
 */
async function firstPage(size: number): Promise<string[]> {
  const filter = new Filter({
    expression: `account.meta.owner.value == params.owner_bytes && account.meta.data_size == uint(${size})`,
    params: { owner_bytes: FilterParamValue.pubkey(PROGRAM.market) },
  });
  const listed = await thru.accounts.list({ filter, page: new PageRequest({ pageSize: 200 }) });
  return listed.accounts.map((row) => row.address.toThruFmt());
}

async function closedAuctions(known?: string[]) {
  const [addresses, height] = await Promise.all([known ?? firstPage(AUCTION_SIZE), thru.blocks.getBlockHeight()]);
  const out = [];
  for (const address of addresses) {
    const acc = await thru.accounts.get(address);
    const a = acc.data?.data ? decodeAuction(acc.data.data) : null;
    if (a?.open && a.bid > 0n && height.finalized > a.endSlot) out.push(a);
  }
  return out.sort((x, y) => Number(x.endSlot - y.endSlot)).slice(0, PER_PASS);
}

/** Open drops nobody can mint from any more. */
async function finishedDrops(known?: string[]) {
  const [addresses, height] = await Promise.all([known ?? firstPage(DROP_SIZE), thru.blocks.getBlockHeight()]);
  const out = [];
  for (const address of addresses) {
    const acc = await thru.accounts.get(address);
    const d = acc.data?.data ? decodeDrop(acc.data.data) : null;
    if (d?.open && ((d.endSlot && height.finalized > d.endSlot) || (d.supply && d.minted >= d.supply))) out.push(d);
  }
  return out.slice(0, PER_PASS);
}

async function submit(by: Signer, call: WalletCall) {
  // The fee payer and the program already take slots 0 and 1.
  const taken = new Set([by.address, call.program]);
  const readWrite = [...new Set(call.readWrite)].filter((a) => !taken.has(a));
  const readOnly = [...new Set(call.readOnly ?? [])].filter((a) => !taken.has(a) && !readWrite.includes(a));
  const signed = await thru.transactions.buildAndSign({
    feePayer: { publicKey: by.address, privateKey: by.privateKey },
    program: call.program,
    header: { fee: 0n, computeUnits: 1_000_000, memoryUnits: 10_000, stateUnits: call.stateUnits ?? 0 },
    accounts: { readWrite, readOnly },
    instructionData: async ({ getAccountIndex }) => call.build((address) => getAccountIndex(decodeAddress(address))),
  });
  for await (const update of thru.transactions.sendAndTrack(signed.rawTransaction, { timeoutMs: 60_000 })) {
    const result = update.executionResult;
    if (!result) continue;
    const signature = update.signature ? encodeSignature(update.signature.value) : "";
    if (result.vmError !== 0 || result.userErrorCode !== 0n) {
      throw new Error(`settle ${signature} failed: vm ${result.vmError}, code 0x${result.userErrorCode.toString(16)}`);
    }
    return signature;
  }
  throw new Error("settle was sent but never confirmed");
}

/** One pass: settle whatever has closed, among `auctions` when given. Returns what it settled. */
export async function settleClosed(auctions?: string[]): Promise<string[]> {
  const by = await signer();
  if (!by) return [];
  const config = await readConfig(thru);
  if (!config) return [];
  const vault = {
    address: vaultAddress(),
    usdAccount: deriveTokenAccountAddress(thru, vaultAddress(), config.usdMint, PROGRAM.token).address,
  };

  const settled: string[] = [];
  for (const a of await closedAuctions(auctions)) {
    if ((keeper.failures.get(a.nft) ?? 0) >= GIVE_UP) continue;
    try {
      const piece = { address: a.nft, mint: a.mint, name: a.nft };
      const plan = await settlePlan(thru, piece, a, config, await readRoyalty(thru, a.mint), vault);
      // A seller, winner or creator with no THRUSD account left gets one opened on their behalf.
      for (const open of plan.opens) await submit(by, openUsdAccountCall(thru, open.owner, config.usdMint, open.account));
      await submit(by, plan.call);
      keeper.failures.delete(a.nft);
      settled.push(a.nft);
    } catch (err) {
      if (isThruRateLimitError(err)) break;
      // 0x701a: someone else settled it first.
      if (!String(err).includes("0x701a")) keeper.failures.set(a.nft, (keeper.failures.get(a.nft) ?? 0) + 1);
    }
  }
  return settled;
}

/** One pass: hand the mint key back for every drop that is over, among `drops` when given. Returns the collections. */
export async function closeFinished(drops?: string[]): Promise<string[]> {
  const by = await signer();
  if (!by) return [];
  const closed: string[] = [];
  for (const d of await finishedDrops(drops)) {
    const key = `drop:${d.mint}`;
    if ((keeper.failures.get(key) ?? 0) >= GIVE_UP) continue;
    try {
      await submit(by, closeDropCall({ mint: d.mint, name: d.mint }));
      keeper.failures.delete(key);
      closed.push(d.mint);
    } catch (err) {
      if (isThruRateLimitError(err)) break;
      keeper.failures.set(key, (keeper.failures.get(key) ?? 0) + 1);
    }
  }
  return closed;
}

export function startKeeper() {
  if (keeper.timer || !process.env.PATINA_KEEPER_KEY) return;
  keeper.timer = setInterval(async () => {
    if (keeper.busy) return;
    keeper.busy = true;
    try {
      const ended = await closeFinished();
      if (ended.length) console.log(`[keeper] closed ${ended.length} finished drop(s)`);
      const done = await settleClosed();
      if (done.length) console.log(`[keeper] settled ${done.length}: ${done.map((n) => n.slice(0, 8)).join(", ")}`);
    } catch (err) {
      console.warn(`[keeper] pass failed: ${String(err).slice(0, 160)}`);
    } finally {
      keeper.busy = false;
    }
  }, EVERY_MS);
  keeper.timer.unref?.();
}
