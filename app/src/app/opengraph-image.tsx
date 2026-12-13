import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const alt = "Patinaa, the NFT marketplace on Thru";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const font = (file: string) => readFile(join(process.cwd(), "assets/fonts", file));

const PAPER = "#ecebe7";
const PAPER_2 = "#f6f5f2";
const PAPER_3 = "#e2e0db";
const TEXT = "#101113";
const TEXT_2 = "#4a4b50";
const TEXT_3 = "#86857f";

/** The favicon's cut stone, facet for facet, standing in for the glass on the landing page. */
function Stone({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="2 1 28 30">
      <g stroke={TEXT} strokeWidth="0.18" strokeLinejoin="round">
        <path d="M3 12 16 2 9.5 12Z" fill="#d8d6d0" />
        <path d="M9.5 12 16 2 22.5 12Z" fill={PAPER_2} />
        <path d="M22.5 12 16 2 29 12Z" fill="#b9b7b1" />
        <path d="M3 12h6.5L16 30Z" fill="#adaba5" />
        <path d="M9.5 12h13L16 30Z" fill={PAPER_3} />
        <path d="M22.5 12H29L16 30Z" fill="#8f8d87" />
      </g>
    </svg>
  );
}

function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32">
      <path d="M16 2 29 12 16 30 3 12Z" fill="none" stroke={TEXT} strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M3 12h26M9.5 12 16 2l6.5 10L16 30 9.5 12Z" fill="none" stroke={TEXT} strokeWidth="1.1" strokeLinejoin="round" opacity="0.55" />
    </svg>
  );
}

export default async function Image() {
  const [display, sans, mono] = await Promise.all([
    font("FunnelDisplay-Regular.ttf"),
    font("FunnelSans-Regular.ttf"),
    font("RedHatMono-Regular.ttf"),
  ]);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "60px 72px 52px",
          color: TEXT,
          backgroundColor: PAPER,
          backgroundImage: `radial-gradient(ellipse 62% 78% at 76% 46%, ${PAPER_2} 0%, ${PAPER} 58%, ${PAPER_3} 100%)`,
        }}
      >
        <span style={{ fontFamily: "Red Hat Mono", fontSize: 19, letterSpacing: 3, color: TEXT_3 }}>THE NFT MARKETPLACE ON THRU</span>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexDirection: "column", width: 700 }}>
            <span style={{ fontFamily: "Funnel Display", fontSize: 128, lineHeight: 0.94, letterSpacing: -5 }}>Nothing</span>
            <span style={{ fontFamily: "Funnel Display", fontSize: 128, lineHeight: 0.94, letterSpacing: -5 }}>hidden.</span>
            <span style={{ fontFamily: "Funnel Sans", fontSize: 28, lineHeight: 1.35, color: TEXT_2, marginTop: 30, width: 620 }}>
              Every listing, offer, bid and sale is recorded on chain, and every trade settles in one transaction.
            </span>
          </div>
          <div style={{ display: "flex", marginRight: 12 }}>
            <Stone size={300} />
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: 22,
            borderTop: "1px solid rgba(16, 17, 19, 0.14)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center" }}>
            <Mark size={34} />
            <span style={{ fontFamily: "Funnel Display", fontSize: 34, letterSpacing: -1, marginLeft: 12 }}>Patinaa</span>
          </div>
          <span style={{ fontFamily: "Red Hat Mono", fontSize: 16, letterSpacing: 2.5, color: TEXT_3 }}>
            LISTINGS · OFFERS · AUCTIONS · DROPS
          </span>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Funnel Display", data: display, style: "normal", weight: 400 },
        { name: "Funnel Sans", data: sans, style: "normal", weight: 400 },
        { name: "Red Hat Mono", data: mono, style: "normal", weight: 400 },
      ],
    },
  );
}
