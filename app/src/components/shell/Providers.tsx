"use client";

import type { ReactNode } from "react";
import { ThruNetwork } from "@thru/wallet";
import { ThruProvider } from "@thru/wallet/react";

import { RPC_URL, WALLET_IFRAME_URL } from "@/chain/network";
import { LiveProvider } from "@/live/LiveProvider";

const config = {
  iframeUrl: WALLET_IFRAME_URL,
  rpcUrl: RPC_URL,
  network: ThruNetwork.Betanet,
  theme: "dark" as const,
  developerMode: true,
  metadata: { appName: "Patinaa" },
};

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThruProvider config={config}>
      <LiveProvider>{children}</LiveProvider>
    </ThruProvider>
  );
}
