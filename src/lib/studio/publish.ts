import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { adminClient } from "@/lib/supabase";
import { normalizeVideoUrl } from "@/lib/video";
import { fetchGemara, StudioError } from "./gemara-fetch";
import { buildEmails, mailConfigured, sendEmails, type Card } from "./email";
import { shortPostPng } from "./short-image";
import { formatDaf } from "@/lib/daf";

// Publishes one approved post sent from the "סטודיו הדף היומי" artifact, in one request:
// prepare every image first (post images, then gemara pages, fetched from daf-yomi.com when the studio asked),
// then write post + version, pages, publish, short post and status with approvals for this version only,
// and finally send the two emails. A failure before publishing rolls back everything this call wrote.

export { StudioError };

type Alts = { A: Card[]; B: Card[]; pick: "A" | "B" };
type Img = { type: string; data: string; label?: string };

export type StudioPayload = {
  v: 1;
  id: string;
  title: string;
  body: string;
  masechet: string;
  daf: number;
  publishOn?: string;
  videoUrl?: string | null;
  approver?: string;
  short: Alts;
  status: Alts;
  images?: Img[];
  gemara?: Img[];
  gemaraAuto?: boolean;
  noGemara?: boolean;
};

export type StudioResult = {
  ok: boolean;
  code: string; // ok | already | gemara | exists | data | site
  error?: string;
  slug?: string;
  url?: string;
  pages?: number;
  images?: number;
  mail?: "sent" | "off" | "failed";
};

const ORIGINALS = "gemara-originals";
const PUBLIC = "gemara";
const TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function fail(code: string, message: string): never {
  throw new StudioError(code, message);
}

function checkCards(kind: "short" | "status", cards: Card[]) {
  if (!Array.isArray(cards)) fail("data", "חסרות חלופות.");
  if (kind === "status") {
    if (cards.length < 3 || cards.length > 6 || cards.some((c) => !c.title?.trim() || !c.text?.trim()))
      fail("data", "הסטטוס צריך 3 עד 6 כרטיסים, כל אחד עם כותרת וטקסט.");
  } else if (cards.length < 2 || cards.some((c) => !c.text?.trim()) || cards.slice(1).some((c) => !c.title?.trim())) {
    fail("data", "בפוסט המקוצר חסר חלק, טקסט או כותרת.");
  }
}

export function validate(p: StudioPayload) {
  if (!p || p.v !== 1) fail("data", "הקישור מהסטודיו לא תקין. אפשר לשלוח שוב מהסטודיו.");
  if (!/^[A-Za-z0-9]{1,40}$/.test(p.id ?? "")) fail("data", "חסר מזהה פוסט.");
  if (!p.body?.trim() || p.body.length > 60000) fail("data", "גוף הפוסט ריק או ארוך מדי.");
  if (!p.title?.trim() || p.title.length > 200) fail("data", "הכותרת ריקה או ארוכה מדי.");
  if (!p.masechet || !Number.isInteger(p.daf) || p.daf < 2 || p.daf > 180) fail("data", "חסרים מסכת או דף.");
  for (const k of ["short", "status"] as const) {
    const a = p[k];
    if (!a || (a.pick !== "A" && a.pick !== "B")) fail("data", k === "short" ? "לא נבחר פוסט מקוצר." : "לא נבחר סטטוס.");
    checkCards(k, a.A);
    checkCards(k, a.B);
  }
  const imgs = [...(p.images ?? []), ...(p.gemara ?? [])];
  if (imgs.length > 12) fail("data", "אפשר עד 12 תמונות ודפים לפוסט.");
  if (imgs.some((i) => !TYPES[i.type] || typeof i.data !== "string")) fail("data", "אפשר רק תמונות PNG, JPG או WebP.");
}

type Prepared = { label: string; ext: string; type: string; original: Buffer; webp: Buffer };

async function toWebp(buf: Buffer, trim: boolean) {
  let img = sharp(buf).rotate();
  if (trim) {
    // like fetch_gemara.py: cut the white margins of the PDF page, keep 30px
    const trimmed = await img.trim({ background: "#ffffff", threshold: 30 }).toBuffer();
    img = sharp(trimmed).extend({ top: 30, bottom: 30, left: 30, right: 30, background: "#ffffff" });
  }
  return img.resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
}

async function prepare(p: StudioPayload): Promise<{ list: Prepared[]; images: number; fetched: boolean }> {
  const list: Prepared[] = [];
  const images = p.images ?? [];
  try {
    for (const [i, im] of images.entries()) {
      const original = Buffer.from(im.data, "base64");
      list.push({ label: images.length === 1 ? "תמונה" : `תמונה ${i + 1}`, ext: TYPES[im.type], type: im.type, original, webp: await toWebp(original, false) });
    }
    for (const [i, g] of (p.gemara ?? []).entries()) {
      const original = Buffer.from(g.data, "base64");
      list.push({ label: g.label?.trim() || (i === 0 ? "עמוד א׳" : i === 1 ? "עמוד ב׳" : "דף נוסף"), ext: TYPES[g.type], type: g.type, original, webp: await toWebp(original, false) });
    }
  } catch {
    fail("data", "אחת התמונות לא תקינה. אפשר להחליף אותה בסטודיו ולשלוח שוב.");
  }
  let fetched = false;
  if (!(p.gemara ?? []).length && p.gemaraAuto && !p.noGemara) {
    for (const g of await fetchGemara(p.masechet, p.daf)) {
      list.push({ label: g.label, ext: "png", type: "image/png", original: g.png, webp: await toWebp(g.png, true) });
    }
    fetched = true;
  }
  return { list, images: images.length, fetched };
}

export async function publishFromStudio(p: StudioPayload, origin: string): Promise<StudioResult> {
  validate(p);
  const db = adminClient();
  const loose = (t: string) => t.replace(/[יו\s]/g, "");
  const { data: ms } = await db.from("masechtot").select("id,name");
  const m = (ms ?? []).filter((r) => loose(r.name) === loose(p.masechet));
  if (m.length !== 1) fail("data", `המסכת ${p.masechet} לא נמצאה באתר.`);
  const masechetId = m[0].id as number;

  const { data: existing } = await db
    .from("posts")
    .select("id,slug,publish_state,current_version_id")
    .eq("masechet_id", masechetId)
    .eq("daf", p.daf);
  for (const e of existing ?? []) {
    if (e.publish_state === "published" && e.current_version_id) {
      const { data: v } = await db.from("post_versions").select("title").eq("id", e.current_version_id).maybeSingle();
      if (v?.title?.trim() === p.title.trim()) {
        // report what is on the site now, so the studio shows the real counts
        const { data: pages } = await db.from("gemara_pages").select("label").eq("post_id", e.id);
        const images = (pages ?? []).filter((x) => x.label?.startsWith("תמונה")).length;
        return { ok: true, code: "already", slug: e.slug, url: `${origin}/posts/${e.slug}`, images, pages: (pages ?? []).length - images, mail: "off" };
      }
    }
    fail("exists", `כבר יש באתר פוסט ל${p.masechet} דף ${p.daf}. כדי לשנות אותו צריך גרסה חדשה בניהול האתר.`);
  }

  // Everything that can fail on input or on daf-yomi.com happens before the first write.
  const { list, images } = await prepare(p);
  const video = normalizeVideoUrl(p.videoUrl ?? "");
  if (!video.ok) fail("data", "קישור הווידאו לא תקין.");

  const written: [string, string][] = [];
  let postId: string | null = null;
  let slug = "";
  try {
    for (let n = 0; n < 20 && !postId; n++) {
      const s = n === 0 ? `${masechetId}-${p.daf}` : `${masechetId}-${p.daf}-${n + 1}`;
      const { data, error } = await db
        .from("posts")
        .insert({ slug: s, masechet_id: masechetId, daf: p.daf, published_on: p.publishOn || null })
        .select("id,slug")
        .maybeSingle();
      if (!error && data) {
        postId = data.id;
        slug = data.slug;
      } else if (error && error.code !== "23505") throw error;
    }
    if (!postId) throw new Error("no free slug");
    const { data: ver, error: verr } = await db
      .from("post_versions")
      .insert({ post_id: postId, version_no: 1, title: p.title.trim(), body: p.body.replace(/\r/g, "").trim(), summary: null, video_url: video.url })
      .select("id")
      .single();
    if (verr) throw verr;
    const versionId = ver.id as string;

    const alt = `דף גמרא, ${p.masechet} דף ${p.daf}`;
    for (const [i, x] of list.entries()) {
      const original = `${postId}/${randomUUID()}.${x.ext}`;
      const image = `${postId}/${randomUUID()}.webp`;
      let r = await db.storage.from(ORIGINALS).upload(original, x.original, { contentType: x.type });
      if (r.error) throw r.error;
      written.push([ORIGINALS, original]);
      r = await db.storage.from(PUBLIC).upload(image, x.webp, { contentType: "image/webp" });
      if (r.error) throw r.error;
      written.push([PUBLIC, image]);
      const ins = await db.from("gemara_pages").insert({ post_id: postId, sort: i + 1, label: x.label, alt_text: alt, image_path: image, original_path: original });
      if (ins.error) throw ins.error;
    }

    const now = new Date().toISOString();
    const pub = await db
      .from("posts")
      .update({ publish_state: "published", current_version_id: versionId, published_on: p.publishOn || now.slice(0, 10), updated_at: now })
      .eq("id", postId);
    if (pub.error) throw pub.error;

    const who = p.approver || "לא צוין";
    for (const [kind, a, word] of [
      ["short_post", p.short, "הפוסט המקוצר"],
      ["status", p.status, "הסטטוס"],
    ] as const) {
      const { data: d, error: de } = await db
        .from("deliverables")
        .upsert({ post_id: postId, post_version_id: versionId, kind }, { onConflict: "post_id,post_version_id,kind" })
        .select("id")
        .single();
      if (de) throw de;
      const { data: rows, error: ae } = await db
        .from("alternatives")
        .upsert(
          (["A", "B"] as const).map((l) => ({ deliverable_id: d.id, label: l.toLowerCase(), cards: a[l].map((c) => ({ title: c.title ?? "", text: c.text ?? "" })) })),
          { onConflict: "deliverable_id,label" },
        )
        .select("id,label");
      if (ae) throw ae;
      const chosen = rows!.find((r) => r.label === a.pick.toLowerCase())!;
      const ap = await db.from("approvals").insert([
        { deliverable_id: d.id, alternative_id: chosen.id, post_version_id: versionId, stage: "content", targets: [], action: `אישור התוכן של ${word}, חלופה ${a.pick.toLowerCase()} (${who}, בסטודיו)` },
        { deliverable_id: d.id, alternative_id: chosen.id, post_version_id: versionId, stage: "action", targets: ["site"], action: `הצגת ${word} באתר (${who}, בסטודיו)` },
      ]);
      if (ap.error) throw ap.error;
    }
  } catch (e) {
    console.error("studio publish failed, rolling back", e);
    if (postId) {
      const { data: vs } = await db.from("post_versions").select("id").eq("post_id", postId);
      const vids = (vs ?? []).map((v) => v.id);
      if (vids.length) await db.from("approvals").delete().in("post_version_id", vids);
      await db.from("deliverables").delete().eq("post_id", postId);
      await db.from("gemara_pages").delete().eq("post_id", postId);
      await db.from("posts").delete().eq("id", postId);
    }
    for (const [bucket, path] of written) await db.storage.from(bucket).remove([path]);
    fail("site", "השמירה באתר נכשלה, ושום דבר לא נשאר באתר. אפשר לנסות שוב.");
  }

  const url = `${origin}/posts/${slug}`;
  let mail: StudioResult["mail"] = "off";
  if (mailConfigured()) {
    try {
      const a = p.short;
      const shortPng = await shortPostPng(a[a.pick], { slug, title: p.title, meta: `${p.masechet}, דף ${formatDaf(p.daf)}` }, origin);
      await sendEmails(buildEmails({ title: p.title, body: p.body, masechet: p.masechet, daf: p.daf, link: `${url}?src=email`, short: a[a.pick], shortPng }));
      mail = "sent";
    } catch (e) {
      console.error("studio email failed", e);
      mail = "failed";
    }
  }
  return { ok: true, code: "ok", slug, url, pages: list.length - images, images, mail };
}
