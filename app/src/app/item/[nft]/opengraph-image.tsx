import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

import { fromRaw } from "@/chain/amount";
import { getPiece } from "@/chain/server";
import { accession } from "@/lib/format";
import { isAddress } from "@/lib/limit";
import { safeFetch } from "@/lib/safe-fetch";
import { seedFrom } from "@/lib/plate-params";

export const alt = "A piece on Patinaa";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const font = (file: string) => readFile(join(process.cwd(), "assets/fonts", file));

/**
 * The card is drawn on our server, so the piece's image is fetched with the same
 * guard as its metadata and inlined. Results are kept for a while: this route has
 * no rate limit of its own, and without the cache every request for the card
 * would make the server download the image again.
 */
const inlined = new Map<string, { at: number; value: Promise<string | null> }>();
const INLINE_TTL_MS = 30 * 60_000;
const INLINE_KEEP = 64;

async function fetchInline(url: string) {
  const res = await safeFetch(url, { timeoutMs: 2500, maxBytes: 1_500_000, accept: "image/png, image/jpeg, image/gif" });
  const type = res?.type.split(";")[0].trim() ?? "";
  if (!res || !/^image\/(png|jpeg|gif)$/.test(type)) return null;
  return `data:${type};base64,${Buffer.from(res.body).toString("base64")}`;
}

function inline(url: string | null) {
  if (!url) return Promise.resolve(null);
  const hit = inlined.get(url);
  if (hit && Date.now() - hit.at < INLINE_TTL_MS) return hit.value;
  const value = fetchInline(url);
  inlined.set(url, { at: Date.now(), value });
  while (inlined.size > INLINE_KEEP) inlined.delete(inlined.keys().next().value!);
  return value;
}

/** Satori cannot run the shader, so the card paints the plate's palette with gradients instead. */
function plateBackground(seed: string) {
  const p = seedFrom(seed);
  const angle = Math.round(90 + (p.seed[0] - 0.5) * 80);
  const green = Math.round(p.oxidation * 100);
  const at = (n: number) => `${Math.round(15 + n * 70)}%`;
  return [
    `radial-gradient(circle at ${at(p.seed[1])} ${at(p.seed[2])}, rgba(116,179,160,0.95) 0%, rgba(44,106,94,0.85) ${green * 0.35}%, transparent ${green * 0.6}%)`,
    `radial-gradient(circle at ${at(1 - p.seed[2])} ${at(1 - p.seed[0])}, rgba(116,179,160,0.9) 0%, transparent ${green * 0.45}%)`,
    `linear-gradient(${angle}deg, #5c2e18 0%, #b86f45 45%, #e2a273 52%, #8a4a2b 70%, #3d1f12 100%)`,
  ].join(", ");
}

export default async function Image({ params }: { params: Promise<{ nft: string }> }) {
  const { nft } = await params;
  const [caslon, italic, mono] = await Promise.all([
    font("LibreCaslonDisplay.ttf"),
    font("LibreCaslonTextItalic.ttf"),
    font("FragmentMono.ttf"),
  ]);
  const detail = isAddress(nft) ? await getPiece(nft).catch(() => null) : null;

  const piece = detail?.piece;
  const art = await inline(piece?.meta.image ?? null);
  const name = piece?.meta.name ?? (piece ? `#${piece.id}` : "Patinaa");
  const listing = detail?.listing?.open ? detail.listing : null;
  const price = listing ? `${fromRaw(BigInt(listing.price), listing.currency)} ${listing.currency}` : "Not listed";

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#120f0c", color: "#ece4d4", padding: 52 }}>
        <div
          style={{
            width: 420,
            height: 526,
            display: "flex",
            padding: 16,
            background: "#1a1511",
            border: "1px solid rgba(236,228,212,0.16)",
          }}
        >
          {art ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={art} alt="" width={388} height={494} style={{ objectFit: "cover" }} />
          ) : (
            <div style={{ width: "100%", height: "100%", display: "flex", backgroundImage: plateBackground(piece?.meta.plate ?? nft) }} />
          )}
        </div>

        <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "space-between", paddingLeft: 56 }}>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontFamily: "Fragment Mono", fontSize: 20, letterSpacing: 3, color: "#c27b4e" }}>
              {piece ? accession(piece.mint, piece.id) : "PATINAA"}
            </span>
            <span style={{ fontFamily: "Caslon Italic", fontSize: 84, lineHeight: 1, marginTop: 26, letterSpacing: -2 }}>{name}</span>
            <span style={{ fontFamily: "Fragment Mono", fontSize: 22, color: "#a99e8a", marginTop: 22 }}>
              {piece?.meta.collection ?? "Untitled collection"}
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontFamily: "Fragment Mono", fontSize: 16, letterSpacing: 3, color: "#6f6556" }}>
              {listing ? "ASKING" : "STATUS"}
            </span>
            <span style={{ fontFamily: "Caslon", fontSize: 64, lineHeight: 1, marginTop: 8 }}>{price}</span>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "baseline",
                marginTop: 40,
                paddingTop: 18,
                borderTop: "1px solid rgba(236,228,212,0.16)",
              }}
            >
              <span style={{ fontFamily: "Caslon", fontSize: 40, letterSpacing: -1 }}>Patinaa</span>
              <span style={{ fontFamily: "Fragment Mono", fontSize: 16, color: "#74b3a0", letterSpacing: 2 }}>ON THRU</span>
            </div>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Caslon", data: caslon, style: "normal", weight: 400 },
        { name: "Caslon Italic", data: italic, style: "italic", weight: 400 },
        { name: "Fragment Mono", data: mono, style: "normal", weight: 400 },
      ],
    },
  );
}
