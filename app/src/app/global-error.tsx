"use client";

/**
 * Only for a failure in the root layout itself, which replaces the whole
 * document; it carries its own styles because the app's are not loaded.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#ecebe7", color: "#101113", fontFamily: "system-ui, sans-serif" }}>
        <title>Patinaa</title>
        <main style={{ display: "grid", placeItems: "center", minHeight: "100vh", padding: 24, textAlign: "center" }}>
          <div style={{ display: "grid", gap: 12, maxWidth: 420 }}>
            <h1 style={{ margin: 0, fontSize: 28, fontWeight: 500, letterSpacing: "-0.02em" }}>Patinaa could not load</h1>
            <p style={{ margin: 0, color: "#4a4b50", lineHeight: 1.5 }}>Something went wrong while starting the page. Trying again usually fixes it.</p>
            <button
              onClick={() => retry()}
              style={{ justifySelf: "center", height: 42, padding: "0 18px", border: 0, borderRadius: 11, background: "#101113", color: "#fff", fontSize: 14, fontWeight: 600, cursor: "pointer" }}
            >
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
