"use client";

import { useCallback, useEffect, useState } from "react";
import { useThru, useWallet } from "@thru/wallet/react";
import { deriveTokenAccountAddress, parseTokenAccountData } from "@thru/programs/token";

import { PROGRAM } from "@/chain/network";
import { readAccount } from "./read";
import { declined, sendThroughWallet, TxError, type WalletCall } from "./submit";

export type TxState =
  | { stage: "idle" }
  | { stage: "sign" }
  | { stage: "submit" }
  | { stage: "done"; signature: string }
  | { stage: "error"; message: string; signature?: string };

export function useSession() {
  const { wallet, connect, disconnect, isConnected, isConnecting, selectedAccount, openAccountMenu } = useWallet();
  const { thru } = useThru();
  const address = isConnected ? (selectedAccount?.address ?? null) : null;

  const signIn = useCallback(() => connect({ metadata: { appId: window.location.origin, appName: "Patinaa" } }), [connect]);

  return { address, thru, wallet, signIn, disconnect, isConnecting, openAccountMenu };
}

const CREATE_SESSION_SECONDS = 120;

export function useTx() {
  const { wallet, thru, address } = useSession();
  const [state, setState] = useState<TxState>({ stage: "idle" });

  const run = useCallback(
    async (call: WalletCall) => {
      if (!wallet || !thru || !address) {
        setState({ stage: "error", message: "Connect a wallet first." });
        return null;
      }
      let session: Awaited<ReturnType<typeof wallet.createSigningSession>> | null = null;
      try {
        // A call that creates an account carries a proof the network only accepts for a few
        // seconds. The wallet approves a short session first, with no clock running, and the
        // call is then built and signed in one go.
        if (call.stateUnits) {
          setState({ stage: "sign" });
          session = await wallet
            .createSigningSession({
              walletAddress: address,
              durationSeconds: CREATE_SESSION_SECONDS,
              review: { appName: "Patinaa", instruction: call.label },
            })
            .catch((err) => {
              if (declined(err)) throw err;
              return null;
            });
        }
        const send = (signer: Parameters<typeof sendThroughWallet>[0]) =>
          sendThroughWallet(signer, thru, address, call, (stage) => setState({ stage }));
        const signature = await send(session ?? wallet).catch((err) => {
          // 92: the wallet program wants the passkey itself for this step, not a session key.
          if (session && err instanceof TxError && err.code === 92n) return send(wallet);
          throw err;
        });
        setState({ stage: "done", signature });
        return signature;
      } catch (err) {
        const message =
          err instanceof TxError ? err.message : declined(err) ? "You declined in the wallet." : String((err as Error)?.message ?? err);
        setState({ stage: "error", message, signature: err instanceof TxError ? err.signature : undefined });
        return null;
      } finally {
        session?.revoke().catch(() => undefined);
      }
    },
    [wallet, thru, address],
  );

  const reset = useCallback(() => setState({ stage: "idle" }), []);
  return { state, run, reset, busy: state.stage === "sign" || state.stage === "submit" };
}

export type Balances = { thru: bigint; usd: bigint | null; usdAccount: string | null; owner: string | null };

export function useBalances(usdMint: string | null, refreshKey = 0) {
  const { thru, address } = useSession();
  const [loaded, setLoaded] = useState<{ key: string; value: Balances } | null>(null);
  const key = `${address}:${usdMint}`;

  useEffect(() => {
    if (!thru || !address) return;
    let cancelled = false;
    (async () => {
      const acc = await readAccount(thru, address);
      let usd: bigint | null = null;
      let usdAccount: string | null = null;
      if (usdMint) {
        usdAccount = deriveTokenAccountAddress(thru, address, usdMint, PROGRAM.token).address;
        // A read that keeps failing throws, leaving the balances unknown rather than showing them empty.
        const tokenAcc = await readAccount(thru, usdAccount);
        usd = tokenAcc ? parseTokenAccountData(tokenAcc).amount : null;
      }
      if (!cancelled) {
        setLoaded({
          key: `${address}:${usdMint}`,
          value: { thru: acc?.meta?.balance ?? 0n, usd, usdAccount, owner: acc?.meta?.owner?.toThruFmt() ?? null },
        });
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [thru, address, usdMint, refreshKey]);

  return address && loaded?.key === key ? loaded.value : null;
}
