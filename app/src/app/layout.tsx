import type { Metadata } from "next";
import { Funnel_Display, Funnel_Sans, Red_Hat_Mono } from "next/font/google";

import { Masthead } from "@/components/shell/Masthead";
import { Providers } from "@/components/shell/Providers";
import "./globals.css";

const display = Funnel_Display({ subsets: ["latin"], variable: "--font-display" });
const text = Funnel_Sans({ subsets: ["latin"], style: ["normal", "italic"], variable: "--font-text" });
const mono = Red_Hat_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: { default: "Patinaa · NFT marketplace on Thru", template: "%s · Patinaa" },
  description:
    "Discover, collect and sell NFTs on Thru. Buy now, make offers or bid in timed auctions, with every trade settled in one transaction and recorded on chain.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${text.variable} ${mono.variable}`}>
      <body>
        <Providers>
          <Masthead />
          {children}
        </Providers>
      </body>
    </html>
  );
}
