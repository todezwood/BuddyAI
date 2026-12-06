"use client";

// Replaces the root layout when that layout itself fails, so it renders its own document and
// gets no global styles: keep it plain.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", background: "#fff8ee", color: "#2b2420", margin: 0 }}>
        <title>Buddy</title>
        <main style={{ maxWidth: 420, margin: "20vh auto", padding: "0 24px", textAlign: "center" }}>
          <h1 style={{ fontSize: 24 }}>I couldn&apos;t load Buddy.</h1>
          <p>Something went wrong on my end. Please try again in a moment.</p>
          <button
            type="button"
            onClick={() => retry()}
            style={{ border: 0, borderRadius: 999, padding: "10px 20px", fontWeight: 600, background: "#2b2420", color: "#fff", cursor: "pointer" }}
          >
            Try again
          </button>
          {digest ? <p style={{ fontSize: 12, opacity: 0.7 }}>Error ID: {digest}</p> : null}
        </main>
      </body>
    </html>
  );
}
