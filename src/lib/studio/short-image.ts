import path from "node:path";
import { createCanvas, GlobalFonts, loadImage, type Canvas } from "@napi-rs/canvas";
import QRCode from "qrcode";
import { drawShortPost } from "@/app/posts/[slug]/shortPostImage";
import { COLORS, type CanvasEnv } from "@/app/posts/[slug]/imageCanvas";
import type { StatusCard } from "@/lib/status";

// The short post as the same 1080x1920 PNG the site offers for download, drawn on the server for the email.
// The site fonts (OFL) ship next to this file, since the server has no web fonts.
let fontsReady = false;
function registerFonts() {
  if (fontsReady) return;
  const dir = path.join(process.cwd(), "src/lib/studio/fonts");
  GlobalFonts.registerFromPath(path.join(dir, "FrankRuhlLibre.ttf"), "Frank Ruhl Libre");
  GlobalFonts.registerFromPath(path.join(dir, "Heebo.ttf"), "Heebo");
  fontsReady = true;
}

export async function shortPostPng(cards: StatusCard[], post: { slug: string; title: string; meta: string }, origin: string): Promise<Buffer> {
  registerFonts();
  const env: CanvasEnv = {
    create: (w, h) => createCanvas(w, h) as unknown as HTMLCanvasElement,
    qr: async (url, size) =>
      (await loadImage(await QRCode.toBuffer(url, { width: size, margin: 1, color: { dark: COLORS.accent, light: "#ffffff" } }))) as unknown as CanvasImageSource,
    origin,
  };
  const canvas = (await drawShortPost(cards, post, env, "email")) as unknown as Canvas;
  return canvas.toBuffer("image/png");
}
