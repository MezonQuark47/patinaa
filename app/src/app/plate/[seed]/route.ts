import sharp from "sharp";

import { gate } from "@/lib/gate";
import { allow, allowSite, tooMany } from "@/lib/limit";
import { plateSigned } from "@/lib/media";
import { PLATE_WIDTHS, PLATE_SEED } from "@/lib/plate-sizes";
import { plateRgb } from "@/lib/plate-pixels";

// A plate takes one to two seconds of CPU the first time; after that the CDN answers.
export const maxDuration = 30;

const HOUR = 3_600_000;
const run = gate(2, 8_000);

const notFound = () => new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
// The page draws the plate on the visitor's GPU when this route says no.
const busy = () => new Response("Busy", { status: 503, headers: { "cache-control": "no-store", "retry-after": "30" } });

/**
 * A plate as a JPEG. It depends only on its seed and width, so it is made once
 * and kept by the CDN and browsers for good; pages no longer wait for each
 * visitor's GPU to draw it. Only seeds the site signed are drawn, and only at
 * their one address: any other query string would be a fresh CDN miss.
 */
export async function GET(req: Request, ctx: RouteContext<"/plate/[seed]">) {
  const { seed } = await ctx.params;
  const url = new URL(req.url);
  const sig = url.searchParams.get("sig") ?? "";
  const width = Number(url.searchParams.get("w"));
  if (!PLATE_SEED.test(seed) || !PLATE_WIDTHS.includes(width) || url.search !== `?sig=${sig}&w=${width}` || !plateSigned(seed, sig)) {
    return notFound();
  }
  if (!(await allow(req, "plate", 120))) return tooMany();
  // Each new plate is a second or two of server CPU; past this the visitors' GPUs draw them.
  if (!(await allowSite("plate", 300, HOUR))) return busy();

  const height = Math.round(width * 1.25);
  const jpeg = await run(() =>
    sharp(Buffer.from(plateRgb(seed, width, height)), { raw: { width, height, channels: 3 } })
      .jpeg({ quality: 84, mozjpeg: true })
      .toBuffer(),
  );
  if (!jpeg) return busy();
  return new Response(new Uint8Array(jpeg), {
    headers: {
      "content-type": "image/jpeg",
      "cache-control": "public, max-age=31536000, s-maxage=31536000, immutable",
    },
  });
}
