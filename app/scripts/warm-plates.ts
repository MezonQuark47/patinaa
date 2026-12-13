/**
 * Asks a deployed site for every current plate at every size once, so its CDN
 * holds them all and no visitor waits for one to be drawn. Plates minted
 * later are drawn on their first view.
 *
 *   npm run warm:plates -- https://patinaa.xyz
 *
 * The plate route only draws addresses the site signed with its own key, so
 * they are read off the site's own pages: every page in its sitemap, each
 * collection page carrying all of that collection's pieces. Nothing here
 * touches the chain, whose account listing is rationed.
 */
import { PLATE_WIDTHS } from "../src/lib/plate-sizes";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PLATE = /\/plate\/[A-Za-z0-9_-]{1,64}\?sig=[A-Za-z0-9_-]+/g;

/** A request the site turned away for load is asked again once it says it is free. */
async function get(url: string, tries = 6): Promise<Response | null> {
  for (let i = 0; i < tries; i++) {
    const res = await fetch(url).catch(() => null);
    if (res && res.status !== 429 && res.status !== 503) return res;
    await res?.arrayBuffer().catch(() => undefined);
    await sleep(Number(res?.headers.get("retry-after") ?? 5) * 1000);
  }
  return null;
}

async function text(url: string) {
  const res = await get(url);
  if (!res?.ok) {
    console.log(`  could not read ${url} (${res?.status ?? "no answer"})`);
    return "";
  }
  return res.text();
}

async function main() {
  const site = (process.argv[2] ?? "").replace(/\/$/, "");
  if (!/^https?:\/\//.test(site)) throw new Error("Pass the site's address, e.g. https://patinaa.xyz");

  const sitemap = await text(`${site}/sitemap.xml`);
  // The sitemap names the production domain; read the same paths from the address given.
  const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => `${site}${new URL(m[1]).pathname}`);
  if (!pages.length) throw new Error(`No pages in ${site}/sitemap.xml`);

  const plates = new Set<string>();
  for (const page of pages) for (const path of (await text(page)).match(PLATE) ?? []) plates.add(path);
  const urls = [...plates].flatMap((src) => PLATE_WIDTHS.map((w) => `${site}${src}&w=${w}`));
  console.log(`${pages.length} pages, ${plates.size} plates, ${urls.length} images`);

  let done = 0;
  let failed = 0;
  // Two at a time: the route draws two at once per instance and limits each caller per minute.
  const worker = async () => {
    while (urls.length) {
      const url = urls.shift()!;
      const res = await get(url);
      if (!res?.ok) {
        failed++;
        console.log(`  failed ${res?.status ?? "no answer"}: ${url}`);
      }
      await res?.arrayBuffer().catch(() => undefined);
      if (++done % 20 === 0) console.log(`  ${done} done`);
    }
  };
  await Promise.all(Array.from({ length: 2 }, worker));
  console.log(`Warmed ${done - failed}, failed ${failed}.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
