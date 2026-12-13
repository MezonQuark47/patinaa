import { cleanName, cleanText } from "@/chain/metadata";
import { allow, tooMany } from "@/lib/limit";
import { pinJson, signedUploadUrl, uploadsEnabled } from "@/lib/pinata";
import { CID, MAX_DESCRIPTION, MAX_TRAITS } from "@/lib/upload-rules";

const TEN_MINUTES = 10 * 60_000;
const fail = (error: string, status: number) => Response.json({ error }, { status, headers: { "cache-control": "no-store" } });

/**
 * Two steps of an upload from Create. `file` hands out a signed address for the
 * image; `metadata` pins the piece's JSON, pointing at that image, and returns
 * the ipfs:// address the NFT stores on chain.
 */
export async function POST(req: Request) {
  if (!uploadsEnabled()) return fail("Uploads are not set up on this site.", 503);
  const body = await req.json().catch(() => null);

  if (body?.kind === "file") {
    if (!(await allow(req, "upload", 10, TEN_MINUTES))) return tooMany();
    const url = await signedUploadUrl();
    return url ? Response.json({ url }, { headers: { "cache-control": "no-store" } }) : fail("Pinata did not answer. Try again in a moment.", 502);
  }

  if (body?.kind === "metadata") {
    if (!(await allow(req, "upload-meta", 20, TEN_MINUTES))) return tooMany();
    const cid = typeof body.image === "string" ? body.image.match(/^ipfs:\/\/([^/?#]+)$/)?.[1] : null;
    if (!cid || !CID.test(cid)) return fail("The image address is not an IPFS address.", 400);
    const name = cleanName(body.name) ?? "Untitled";
    const description = cleanText(body.description, MAX_DESCRIPTION);
    const collection = cleanName(body.collection);
    const attributes = (Array.isArray(body.attributes) ? body.attributes : [])
      .map((a: { trait_type?: unknown; value?: unknown }) => ({
        trait_type: cleanText(typeof a?.trait_type === "string" ? a.trait_type : null, 60),
        value: cleanText(typeof a?.value === "string" ? a.value : null, 60),
      }))
      .filter((a: { trait_type: string | null; value: string | null }) => a.trait_type && a.value)
      .slice(0, MAX_TRAITS);
    // The fields marketplaces read (OpenSea's metadata standard); Patinaa reads `collection` too.
    const doc = {
      name,
      ...(description && { description }),
      image: `ipfs://${cid}`,
      ...(collection && { collection }),
      ...(attributes.length && { attributes }),
    };
    const pinned = await pinJson(doc, "metadata.json");
    return pinned
      ? Response.json({ uri: `ipfs://${pinned}` }, { headers: { "cache-control": "no-store" } })
      : fail("Pinata did not save the details. Try again in a moment.", 502);
  }

  return fail("Unknown upload step.", 400);
}
