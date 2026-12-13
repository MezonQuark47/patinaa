export const RPC_URL = process.env.NEXT_PUBLIC_THRU_RPC_URL ?? "https://rpc.betanet.thru.org";
export const EXPLORER_URL = "https://scan.thru.org";
export const WALLET_IFRAME_URL = "https://app.tid.sh/embedded";

export const PROGRAM = {
  market: process.env.NEXT_PUBLIC_PATINA_PROGRAM ?? "tag4KEg5EFpjiRDJ_QVCAu9EuY6scpvOHsUbxr-c8AkXCp",
  nft: "taNFTjOaeDBSPHNf0LVRWAkF4raUFQgrz0EQIgJd60ENb5",
  token: "taTOKEN7TE2HRGzqz7EjLibc6ieCwuXys5Bhb2-Sq8ZZ_1",
  eoa: "taEOApimkowJve0JG2gZqRXJj84GwzB9QmkNAJUFoxykj2",
  wallet: "taPASSIvjIgz2kZ1CIIhvbT00XV9Ve5kZ2I9uDLanzIgbA",
} as const;

/** Betanet's dollar (ticker UUSD): what the wallet's deposits and the faucet pay out in. Trades follow the market config. */
export const THRUSD_MINT = process.env.NEXT_PUBLIC_THRUSD_MINT || "tac_rV85xIbDw3lZ33fHXrW8K6I9NpbmPJBS58-tDWVPNj";

export type Currency = "THRU" | "THRUSD";

export const CURRENCY_CODE: Record<Currency, number> = { THRU: 0, THRUSD: 1 };
export const CURRENCY_BY_CODE: Record<number, Currency> = { 0: "THRU", 1: "THRUSD" };
export const DECIMALS: Record<Currency, number> = { THRU: 9, THRUSD: 6 };

export const explorer = {
  address: (address: string) => `${EXPLORER_URL}/address/${address}?network=betanet`,
  tx: (signature: string) => `${EXPLORER_URL}/tx/${signature}?network=betanet`,
};

/**
 * There is no index to page through, so a collection's pieces are read one
 * account at a time. On betanet Patinaa reads, shows and lets you mint up to
 * this many per collection.
 */
export const PIECES_PER_COLLECTION = 240;

/**
 * Betanet nodes only answer for roughly the last day and a half, so a 7-day,
 * 30-day or all-time figure is really that window. Shown beside those ranges.
 */
export const HISTORY_NOTE = "Betanet keeps about the last day and a half of history, so longer ranges only cover that.";
