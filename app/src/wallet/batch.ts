"use client";

import { useCallback, useState } from "react";

import { declined, sendThroughWallet, TxError, type WalletCall } from "./submit";
import { useSession } from "./useSession";

export type StepState =
  | { stage: "queued" }
  | { stage: "sign" | "submit" }
  | { stage: "done"; signature: string }
  | { stage: "skipped"; message: string }
  | { stage: "error"; message: string; signature?: string };

export type Step = {
  key: string;
  /** Builds the call right before it runs; a string skips the step with that reason. */
  prepare: () => Promise<WalletCall | string>;
};

export type BatchPhase = "idle" | "session" | "running" | "done";

/** Long enough for twenty purchases on a slow connection; the session is revoked as soon as the run ends. */
const SESSION_SECONDS = 15 * 60;

function describe(err: unknown): { message: string; signature?: string } {
  if (err instanceof TxError) return { message: err.message, signature: err.signature };
  if (declined(err)) return { message: "Declined in the wallet." };
  return { message: String((err as Error)?.message ?? err) };
}

/**
 * Runs several wallet calls one after another. With more than one call the
 * wallet is asked once for a short signing session, so the user approves the
 * whole run instead of every step; if the wallet cannot open one, each step
 * falls back to its own approval.
 */
export function useBatch() {
  const { wallet, thru, address } = useSession();
  const [steps, setSteps] = useState<Record<string, StepState>>({});
  const [phase, setPhase] = useState<BatchPhase>("idle");
  const [note, setNote] = useState<string | null>(null);

  const run = useCallback(
    async (list: Step[], purpose: string): Promise<string[]> => {
      if (!wallet || !thru || !address || !list.length) return [];
      setNote(null);
      setSteps(Object.fromEntries(list.map((s) => [s.key, { stage: "queued" }])));

      let signer: Parameters<typeof sendThroughWallet>[0] = wallet;
      let session: Awaited<ReturnType<typeof wallet.createSigningSession>> | null = null;
      if (list.length > 1) {
        setPhase("session");
        try {
          session = await wallet.createSigningSession({
            walletAddress: address,
            durationSeconds: SESSION_SECONDS,
            review: { appName: "Patinaa", instruction: purpose },
          });
          signer = session;
        } catch (err) {
          if (declined(err)) {
            setSteps({});
            setPhase("idle");
            setNote("You declined the session, so nothing was sent.");
            return [];
          }
          setNote("The wallet could not open a session, so it will ask for each one.");
        }
      }

      setPhase("running");
      const done: string[] = [];
      // A live session signs without asking; it must not outlast the run, whatever happens in it.
      try {
        for (let i = 0; i < list.length; i++) {
          const step = list[i];
          const mark = (next: StepState) => setSteps((prev) => ({ ...prev, [step.key]: next }));
          try {
            const call = await step.prepare();
            if (typeof call === "string") {
              mark({ stage: "skipped", message: call });
              continue;
            }
            const signature = await sendThroughWallet(signer, thru, address, call, (stage) => mark({ stage }));
            mark({ stage: "done", signature });
            done.push(step.key);
          } catch (err) {
            mark({ stage: "error", ...describe(err) });
            // Declining one approval when there is no session means "stop", not "skip this one".
            if (!session && declined(err)) {
              const rest = list.slice(i + 1).map((s) => [s.key, { stage: "skipped", message: "Stopped" }] as const);
              setSteps((prev) => ({ ...prev, ...Object.fromEntries(rest) }));
              break;
            }
          }
        }
      } finally {
        if (session) await session.revoke().catch(() => undefined);
      }
      setPhase("done");
      return done;
    },
    [wallet, thru, address],
  );

  const reset = useCallback(() => {
    setSteps({});
    setPhase("idle");
    setNote(null);
  }, []);

  return { steps, phase, note, run, reset, busy: phase === "session" || phase === "running" };
}

/** Clears the server's short caches for everything a run touched. */
export async function forgetAfter(nfts: string[], owner: string) {
  await fetch("/api/refresh", { method: "POST", body: JSON.stringify({ nfts, owner }) }).catch(() => undefined);
}
