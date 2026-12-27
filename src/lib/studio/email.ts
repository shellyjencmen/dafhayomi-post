import nodemailer from "nodemailer";
import { formatDaf } from "@/lib/daf";

// The two weekly emails to Avi, sent from the site's server after a post is published.
// Shelly 27.12.2026: email 1 = the chosen short post as an image + a link to the post;
// email 2 = the full post (format approved 29.10.2026, see docs/runbook/email/build_email.py) + a link.
// Sent only when GMAIL_USER, GMAIL_APP_PASSWORD and STUDIO_MAIL_TO are all set.

const SUBJECT_PREFIX = "רעיון אחד על הדף היומי, כל שבוע";
const LINK_TEXT = "אפשר לראות את הפוסט עם דפי הגמרא באתר";
const INTERNAL_LINE = /^עמוד\s*[אב][׳']?$/;
const INLINE = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*(.+?)\*\*(?!\*)|\*(.+?)\*/;

export type Card = { title: string; text: string };

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");

function hebrewDaf(n: number) {
  const out = formatDaf(n);
  return out.length === 1 ? out + "'" : out.slice(0, -1) + '"' + out.slice(-1);
}

function inlineHtml(text: string): string {
  let out = "";
  let rest = text;
  while (rest) {
    const m = INLINE.exec(rest);
    if (!m) return out + esc(rest);
    out += esc(rest.slice(0, m.index));
    if (m[2]) out += `<a href="${esc(m[2])}">${inlineHtml(m[1])}</a>`;
    else if (m[3] !== undefined) out += `<b>${inlineHtml(m[3])}</b>`;
    else out += `<i>${inlineHtml(m[4])}</i>`;
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

const inlineText = (text: string) => text.replace(new RegExp(INLINE, "g"), (_a, l, _u, b, i) => l ?? `*${b ?? i}*`);

function paragraphs(body: string) {
  const paras = body.replace(/\r\n/g, "\n").split("\n\n").map((p) => p.trim()).filter(Boolean);
  while (paras.length && INTERNAL_LINE.test(paras[paras.length - 1])) paras.pop();
  return paras;
}

const wrap = (inner: string) =>
  `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:16px;line-height:1.7;max-width:640px">${inner}</div>`;

export type Mail = { subject: string; html: string; text: string; attachments?: { filename: string; content: Buffer; cid: string; contentType: string }[] };

export function buildEmails(p: { title: string; body: string; masechet: string; daf: number; link: string; short: Card[]; shortPng: Buffer }): Mail[] {
  const subject = `${SUBJECT_PREFIX} - ${p.masechet} ${hebrewDaf(p.daf)} - ${p.title.trim()}`;
  const paras = paragraphs(p.body);
  const full = {
    subject,
    html: wrap(
      `<h2>${esc(p.title.trim())}</h2>` +
        paras.map((x) => "<p>" + x.split("\n").map(inlineHtml).join("<br>") + "</p>").join("") +
        `<p><a href="${esc(p.link)}">${LINK_TEXT}</a></p>`,
    ),
    text: [p.title.trim(), ...paras.map(inlineText), `${LINK_TEXT}\n${p.link}`].join("\n\n"),
  };
  const short: Mail = {
    subject: `${subject} - פוסט מקוצר`,
    html: wrap(
      `<p><img src="cid:short-post" alt="הפוסט בקצרה" style="max-width:100%;width:480px;height:auto;border:0"></p>` +
        `<p><a href="${esc(p.link)}">${LINK_TEXT}</a></p>`,
    ),
    text: [...p.short.map((c) => (c.title ? `${c.title}\n${c.text}` : c.text)), `${LINK_TEXT}\n${p.link}`].join("\n\n"),
    attachments: [{ filename: "הפוסט-בקצרה.png", content: p.shortPng, cid: "short-post", contentType: "image/png" }],
  };
  return [short, full];
}

export function mailConfigured() {
  return Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD && process.env.STUDIO_MAIL_TO);
}

export async function sendEmails(mails: Mail[]) {
  const transport = nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD },
  });
  for (const m of mails) {
    await transport.sendMail({ from: process.env.GMAIL_USER, to: process.env.STUDIO_MAIL_TO, ...m });
  }
}
