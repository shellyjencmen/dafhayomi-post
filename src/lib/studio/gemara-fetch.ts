import ids from "./gemara_ids.json";

// Fetches the two amudim of a daf from daf-yomi.com as PDFs and renders each to a PNG.
// Page ids are linear per masechet: id(amud a) = first + 2 * (daf - 2), amud b = that + 1.
// Throws StudioError("gemara") with a Hebrew message on any failure.

export class StudioError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

const TABLE = ids as { first: Record<string, number>; next_first: Record<string, number> };
const loose = (s: string) => s.replace(/[יו\s]/g, "");

export function gemaraIds(masechet: string, daf: number): [number, number] {
  const key = Object.keys(TABLE.first).find((k) => loose(k) === loose(masechet));
  if (!key) throw new StudioError("gemara", `המסכת ${masechet} לא מוכרת לאתר הדף היומי.`);
  const a = TABLE.first[key] + 2 * (daf - 2);
  if (daf < 2 || a + 1 >= TABLE.next_first[key]) throw new StudioError("gemara", `אין דף ${daf} במסכת ${masechet}.`);
  return [a, a + 1];
}

async function renderPdf(data: Uint8Array): Promise<Buffer> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { createCanvas } = await import("@napi-rs/canvas");
  const doc = await getDocument({ data, disableFontFace: true, isEvalSupported: false, useSystemFonts: false }).promise;
  try {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: 200 / 72 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // @napi-rs/canvas implements the 2D context pdf.js needs.
    await page.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport }).promise;
    return canvas.toBuffer("image/png");
  } finally {
    await doc.destroy();
  }
}

export async function fetchGemara(masechet: string, daf: number): Promise<{ label: string; png: Buffer }[]> {
  const pair = gemaraIds(masechet, daf);
  const out: { label: string; png: Buffer }[] = [];
  for (const [i, id] of pair.entries()) {
    let data: Uint8Array;
    try {
      const res = await fetch(`https://daf-yomi.com/Data/UploadedFiles/DY_Page/${id}.pdf`, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(20000),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(String(res.status));
      data = new Uint8Array(await res.arrayBuffer());
    } catch {
      throw new StudioError("gemara", "אתר הדף היומי לא החזיר את דפי הגמרא. אפשר להעלות אותם בסטודיו ולנסות שוב.");
    }
    if (new TextDecoder().decode(data.slice(0, 4)) !== "%PDF") {
      throw new StudioError("gemara", "אתר הדף היומי חסם את ההורדה. אפשר להעלות את הדפים בסטודיו ולנסות שוב.");
    }
    try {
      out.push({ label: i === 0 ? "עמוד א׳" : "עמוד ב׳", png: await renderPdf(data) });
    } catch (e) {
      console.error("gemara render failed", e);
      throw new StudioError("gemara", "לא הצלחתי להפוך את דף הגמרא לתמונה. אפשר להעלות את הדפים בסטודיו ולנסות שוב.");
    }
  }
  return out;
}
