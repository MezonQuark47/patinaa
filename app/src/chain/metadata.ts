export type PieceMeta = {
  name: string | null;
  collection: string | null;
  description: string | null;
  image: string | null;
  /** The image through the site's media route (resized and cached), set on the server; add &w=. */
  media?: string | null;
  /** Seed for a generative plate when the piece has no image of its own. */
  plate: string | null;
  /** The plate route's signed address for this piece's plate, set on the server; add &w=. */
  plateSrc?: string | null;
  json: string | null;
  attributes: { type: string; value: string }[];
};

export const emptyMeta: PieceMeta = { name: null, collection: null, description: null, image: null, plate: null, json: null, attributes: [] };
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i;
const TEXT_LIMIT = 400;

/**
 * Names and descriptions come from whoever minted the piece. Control characters
 * and bidirectional overrides are removed so a name cannot render as something
 * other than what it says (a right-to-left override can make "gpj.exe" read as
 * "exe.jpg", or disguise one collection's name as another's).
 */
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f­؜᠎​-‏‪-‮⁠-⁩﻿]/g;

export function cleanText(value: string | null | undefined, limit = TEXT_LIMIT): string | null {
  if (typeof value !== "string") return null;
  const text = value
    .replace(INVISIBLE, "")
    .replace(/[^\S\n]+/g, " ")
    .trim();
  return text ? text.slice(0, limit) : null;
}

/** Patinaa-minted plates pack everything into the 256-byte URI slot. */
export function plateUri(seed: string, name: string, collection: string) {
  const qs = new URLSearchParams({ n: name, c: collection }).toString();
  const uri = `patina:plate/${seed}?${qs}`;
  if (new TextEncoder().encode(uri).length > 256) throw new Error("Name and collection are too long to fit on-chain");
  return uri;
}

/**
 * Names that fill a whole line of a page's title, uncut, still read as names;
 * past this they are cut short. Patinaa's own forms ask for far less, but a
 * piece minted elsewhere can name itself anything.
 */
const NAME_LIMIT = 80;

export function cleanName(value: string | null | undefined): string | null {
  const text = cleanText(value);
  if (!text || text.length <= NAME_LIMIT) return text;
  return `${text.slice(0, NAME_LIMIT - 1).trimEnd()}…`;
}

/**
 * Image addresses come from whoever minted the piece. Only HTTPS (and IPFS or
 * Arweave through a public gateway) is shown, so a piece cannot load over plain
 * HTTP or smuggle in some other scheme. The server fetches IPFS files from
 * several gateways, whichever this address names.
 */
export function safeImage(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  // Both ipfs://<cid> and the older ipfs://ipfs/<cid> are in use.
  if (v.startsWith("ipfs://")) return `https://ipfs.io/ipfs/${v.slice(7).replace(/^ipfs\//, "")}`;
  if (v.startsWith("ar://")) return `https://arweave.net/${v.slice(5)}`;
  try {
    return new URL(v).protocol === "https:" ? v : null;
  } catch {
    return null;
  }
}

function fromJson(raw: unknown): PieceMeta {
  if (!raw || typeof raw !== "object") return emptyMeta;
  const o = raw as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? cleanText(v) : null);
  return {
    ...emptyMeta,
    name: cleanName(str(o.name)),
    collection: cleanName(str(o.collection) ?? str((o.collection as Record<string, unknown> | undefined)?.name)),
    description: str(o.description),
    image: safeImage(o.image) ?? safeImage(o.image_url),
    attributes: Array.isArray(o.attributes)
      ? o.attributes
          .map((a: Record<string, unknown>) => ({
            type: cleanText(String(a?.trait_type ?? a?.type ?? ""), 60) ?? "",
            value: cleanText(String(a?.value ?? ""), 60) ?? "",
          }))
          .filter((a) => a.type && a.value)
          .slice(0, 24)
      : [],
  };
}

export function parseUri(uri: string): PieceMeta {
  const value = uri.trim();
  if (!value) return emptyMeta;

  if (value.startsWith("patina:plate/")) {
    const [path, query = ""] = value.slice("patina:plate/".length).split("?");
    const params = new URLSearchParams(query);
    return { ...emptyMeta, plate: path, name: cleanName(params.get("n")), collection: cleanName(params.get("c")) };
  }

  if (value.startsWith("data:application/json")) {
    const comma = value.indexOf(",");
    const body = value.slice(comma + 1);
    try {
      const text = value.slice(0, comma).includes(";base64") ? atob(body) : decodeURIComponent(body);
      return fromJson(JSON.parse(text));
    } catch {
      return emptyMeta;
    }
  }

  const url = safeImage(value);
  if (!url) return emptyMeta;
  return IMAGE_EXT.test(value) ? { ...emptyMeta, image: url } : { ...emptyMeta, json: url };
}

/** Parses a metadata document fetched from `json`. */
export function parseJsonDocument(text: string): PieceMeta {
  try {
    return fromJson(JSON.parse(text));
  } catch {
    return emptyMeta;
  }
}

/**
 * A drop's URI for generated plates. Numbered, every piece gets its own plate
 * and its number in the name; otherwise every piece is the same edition.
 */
export function plateTemplate(seed: string, name: string, collection: string, numbered: boolean) {
  const qs = new URLSearchParams({ n: numbered ? `${name} #{n}` : name, c: collection }).toString().replaceAll("%7Bn%7D", "{n}");
  const uri = `patina:plate/${seed}${numbered ? "{n}" : ""}?${qs}`;
  if (new TextEncoder().encode(uri).length + (numbered ? 34 : 0) > 256) throw new Error("Name and collection are too long to fit on-chain");
  return uri;
}
