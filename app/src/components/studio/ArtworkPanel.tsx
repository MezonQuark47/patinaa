"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { LivePlate } from "@/components/plate/LivePlate";
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from "@/lib/upload-rules";
import { uploadArtwork, uploadProblem, type UploadDetails, type UploadStage } from "@/wallet/upload";
import { UploadIcon } from "./Frame";
import c from "./create.module.css";

export type ArtMode = "file" | "plate" | "url";

const randomHex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
const megabytes = (n: number) => `${(n / 1024 / 1024).toFixed(n < 1024 * 1024 ? 2 : 1)} MB`;

/**
 * The artwork a piece or drop is made from: an uploaded file, a plate drawn
 * from a seed, or a link to an image or metadata elsewhere.
 */
export function useArtwork(uploads: boolean) {
  const [mode, setMode] = useState<ArtMode>(uploads ? "file" : "plate");
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [seed, setSeed] = useState(() => randomHex(12));
  const [url, setUrl] = useState("");
  const [stage, setStage] = useState<UploadStage | null>(null);
  const [uploaded, setUploaded] = useState<{ key: string; uri: string } | null>(null);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const pick = (picked: File | undefined) => {
    if (!picked) return;
    const why = uploadProblem(picked);
    setProblem(why);
    if (!why) setFile(picked);
  };

  /**
   * Puts the file and these details on IPFS. Asking again with the same file
   * and details (a mint retried after the wallet said no) reuses the upload.
   */
  const upload = async (details: UploadDetails) => {
    if (!file) throw new Error("Add an image to upload.");
    const key = JSON.stringify([file.name, file.size, file.lastModified, details]);
    if (uploaded?.key === key) return uploaded.uri;
    try {
      const uri = await uploadArtwork(file, details, setStage);
      setUploaded({ key, uri });
      return uri;
    } finally {
      setStage(null);
    }
  };

  const reset = () => {
    setFile(null);
    setProblem(null);
    setSeed(randomHex(12));
    setUrl("");
    setUploaded(null);
  };

  const ready = mode === "file" ? Boolean(file) : mode === "url" ? /^(https|ipfs|ar):\/\/\S+$/.test(url.trim()) : true;

  return { mode, setMode, file, pick, problem, preview, seed, reseed: () => setSeed(randomHex(12)), url, setUrl, stage, upload, reset, ready };
}

export type ArtworkState = ReturnType<typeof useArtwork>;

export function ArtworkPanel({ art, uploads, locked }: { art: ArtworkState; uploads: boolean; locked?: string }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Only a web address can be shown straight away; IPFS and Arweave links are read by the server once minted.
  const shown = art.mode === "url" && art.ready && art.url.trim().startsWith("https://");

  if (locked) {
    return (
      <div className={c.media}>
        <span className={c.mediaLabel}>Artwork</span>
        <div className={c.stageBox}>
          <span className={c.dropText}>{locked}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={c.media}>
      <div className={c.mediaLabel}>
        <span>Artwork</span>
        <div className={c.sources} role="tablist" aria-label="Where the artwork comes from">
          {uploads && (
            <button role="tab" aria-selected={art.mode === "file"} onClick={() => art.setMode("file")}>
              Upload
            </button>
          )}
          <button role="tab" aria-selected={art.mode === "plate"} onClick={() => art.setMode("plate")}>
            Generate
          </button>
          <button role="tab" aria-selected={art.mode === "url"} onClick={() => art.setMode("url")}>
            Link
          </button>
        </div>
      </div>

      {art.mode === "file" ? (
        <label
          className={c.stageBox}
          data-filled={art.preview ? "" : undefined}
          data-over={over || undefined}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setOver(false);
            art.pick(e.dataTransfer.files[0]);
          }}
        >
          {art.preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={art.preview} alt="" />
          ) : (
            <span className={c.dropText}>
              <UploadIcon />
              <span>
                <b>Click to upload</b> or drag and drop
              </span>
              <small>PNG, JPEG, GIF, WebP or AVIF · up to {MAX_UPLOAD_BYTES / 1024 / 1024} MB</small>
            </span>
          )}
          <input
            ref={input}
            type="file"
            accept={UPLOAD_TYPES.join(",")}
            onChange={(e) => {
              art.pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      ) : art.mode === "plate" ? (
        <div className={c.stageBox} data-filled="">
          <LivePlate seed={art.seed} />
        </div>
      ) : (
        <div className={c.stageBox} data-filled={shown ? "" : undefined}>
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={art.url.trim()} alt="" />
          ) : (
            <span className={c.dropText}>
              {art.ready
                ? "No preview here for this kind of link; the item page shows it once minted."
                : "A link to an image, or to a metadata file in the usual NFT format"}
              <small>https://, ipfs:// and ar:// addresses work</small>
            </span>
          )}
        </div>
      )}

      <div className={c.mediaFoot}>
        {art.mode === "file" &&
          (art.file ? (
            <>
              <span>
                {art.file.name} · {megabytes(art.file.size)}
              </span>
              <button onClick={() => input.current?.click()}>Replace</button>
            </>
          ) : (
            <span>Saved to IPFS and pinned by Patinaa. Any IPFS gateway can serve it, and anyone can pin a copy.</span>
          ))}
        {art.mode === "plate" && (
          <>
            <span>
              Seed <code>{art.seed}</code> · rub it with the cursor
            </span>
            <button onClick={art.reseed}>New seed</button>
          </>
        )}
        {art.mode === "url" && (
          <input
            className={c.input}
            value={art.url}
            onChange={(e) => art.setUrl(e.target.value)}
            placeholder="https://…/piece.png"
            spellCheck={false}
            aria-label="Artwork link"
          />
        )}
      </div>
      {art.problem && <p className={c.error}>{art.problem}</p>}
    </div>
  );
}
