import type { Thru } from "@thru/sdk/client";
import { decodeAddress, encodeSignature } from "@thru/sdk/helpers";
import { buildWalletAccountContext, bytesToBase64 } from "@thru/programs/wallet";

import type { IndexOf } from "@/chain/instructions";
import { MARKET_ERRORS } from "@/chain/errors";
import { PROGRAM } from "@/chain/network";

type Signer = {
  signTransaction(intent: {
    walletAddress?: string;
    programAddress: string;
    instructionData: string;
    readWriteAddresses?: string[];
    readOnlyAddresses?: string[];
    stateUnits?: number;
    review?: { appName: string; programAddress: string; instruction?: string };
  }): Promise<string>;
};

export type WalletCall = {
  program: string;
  readWrite: string[];
  readOnly?: string[];
  build: (at: IndexOf) => Uint8Array | Promise<Uint8Array>;
  /** Number of accounts this call creates. */
  stateUnits?: number;
  label: string;
};

const STALE =
  "Creating a new account has to be approved within about ten seconds, and this approval took longer. Try again and confirm right away.";

/** Turns a failed transaction's error into a sentence, by the program that raised it. */
function explain(program: string | undefined, code: number, vmError: number) {
  if (!code) return `The network rejected the transaction (VM error ${vmError}).`;
  switch (program) {
    case PROGRAM.market:
      return code === 0x7010 ? STALE : (MARKET_ERRORS[code] ?? `The market program refused it (code ${code}).`);
    case PROGRAM.token:
      if (code === 4) return "Not enough THRUSD in your wallet.";
      if (code === 17 || code === 20) return STALE;
      return `The token program refused it (code ${code}).`;
    case PROGRAM.wallet:
      if (code === 91) return "Your wallet approval has expired. Reconnect and try again.";
      if (code === 92) return "This step needs your passkey itself. Try again and approve it in the wallet.";
      return `Your wallet refused it (code ${code}).`;
    case PROGRAM.nft:
      return code === 4 ? "This wallet is not allowed to do that with this piece." : `The NFT program refused it (code ${code}).`;
    default:
      return MARKET_ERRORS[code] ?? `The network rejected the transaction (code ${code}).`;
  }
}

export const declined = (err: unknown) => /reject|denied|cancel|closed/i.test(String((err as Error)?.message ?? err));

export class TxError extends Error {
  constructor(
    message: string,
    readonly signature?: string,
    readonly code?: bigint,
  ) {
    super(message);
  }
}

function base64ToBytes(value: string) {
  const bin = atob(value);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sendThroughWallet(
  signer: Signer,
  thru: Thru,
  walletAddress: string,
  call: WalletCall,
  onStage?: (stage: "sign" | "submit") => void,
): Promise<string> {
  // The wallet wraps our instruction in its own program and picks the fee
  // payer, so slot 0 and 1 are spoken for. This context mirrors that layout.
  // The wallet's own account is always in the transaction; listing it again as read-only would clash.
  const ctx = buildWalletAccountContext({
    walletAddress,
    readWriteAccounts: call.readWrite.map((a) => decodeAddress(a)),
    readOnlyAccounts: [call.program, ...(call.readOnly ?? [])].filter((a) => a !== walletAddress).map((a) => decodeAddress(a)),
  });
  const data = await call.build((address) => ctx.getAccountIndex(decodeAddress(address)));

  onStage?.("sign");
  const signed = await signer.signTransaction({
    walletAddress,
    programAddress: call.program,
    instructionData: bytesToBase64(data),
    readWriteAddresses: ctx.readWriteAddresses,
    readOnlyAddresses: ctx.readOnlyAddresses,
    stateUnits: call.stateUnits ?? 0,
    review: { appName: "Patinaa", programAddress: call.program, instruction: call.label },
  });

  onStage?.("submit");
  for await (const update of thru.transactions.sendAndTrack(base64ToBytes(signed), { timeoutMs: 60_000 })) {
    const result = update.executionResult;
    if (!result) continue;
    const signature = update.signature ? encodeSignature(update.signature.value) : undefined;
    if (result.vmError !== 0 || result.userErrorCode !== 0n) {
      // Slot 0 is the fee payer and slot 1 the wallet program; our accounts follow.
      const slots = [undefined, PROGRAM.wallet, ...ctx.readWriteAddresses, ...ctx.readOnlyAddresses];
      const program = slots[(await failingProgram(thru, signature)) ?? -1];
      throw new TxError(explain(program, Number(result.userErrorCode), result.vmError), signature, result.userErrorCode);
    }
    return signature ?? "";
  }
  throw new TxError("Sent, but the network did not confirm in time. Check your vault in a moment.");
}

/** The tracking stream leaves out which program failed; the stored transaction has it. */
async function failingProgram(thru: Thru, signature: string | undefined) {
  if (!signature) return undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return (await thru.transactions.get(signature)).executionResult?.errorProgramAccIdx;
    } catch {
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  return undefined;
}
