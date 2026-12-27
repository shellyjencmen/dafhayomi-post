"use client";

import { useEffect, useState } from "react";
import styles from "./receive.module.css";

// Opened from the studio's "להעלות לאתר" link. The post travels in the hash (#d=<base64url gzip JSON>),
// which never reaches any server log. The page posts it to /api/studio/publish and then offers a link
// back to the studio whose hash carries the result: #r-<studio id>-<code>[-<slug>][-i<images>-g<pages>].

type Result = { ok: boolean; code: string; error?: string; slug?: string; url?: string; pages?: number; images?: number; mail?: "sent" | "off" | "failed" };
type Meta = { id: string; title: string; back: string };
const KEY = "studio-payload";

async function decode(b64: string): Promise<string> {
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

function backLink(meta: Meta, r: Result) {
  if (!/^https:\/\/claude\.ai\/[A-Za-z0-9/_-]+$/.test(meta.back)) return null;
  const code = r.ok ? (r.code === "already" ? "already" : r.mail === "sent" ? "ok" : r.mail === "failed" ? "oknomail" : "okoff") : r.code;
  const slug = r.slug && /^[0-9-]+$/.test(r.slug) ? `-${r.slug}` : "";
  // details for the studio's step list: -i<post images> -g<gemara pages> (plain #name only, so letters, digits and hyphens)
  const counts = r.ok ? `-i${r.images ?? 0}-g${r.pages ?? 0}` : "";
  return `${meta.back}#r-${meta.id}-${code}${slug}${counts}`;
}

export default function Receive() {
  const [phase, setPhase] = useState<"loading" | "working" | "login" | "done" | "none">("loading");

  // Shelly 27.12.2026: the page must stay open until the result shows; warn before leaving mid-upload.
  useEffect(() => {
    if (phase !== "working") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [phase]);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    (async () => {
      let json = "";
      const m = location.hash.match(/^#d=([A-Za-z0-9_-]+)$/);
      try {
        if (m) {
          json = await decode(m[1]);
          localStorage.setItem(KEY, json);
          history.replaceState(null, "", location.pathname);
        } else json = localStorage.getItem(KEY) || "";
      } catch {
        json = "";
      }
      if (!json) return setPhase("none");
      let p: Meta & Record<string, unknown>;
      try {
        p = JSON.parse(json);
      } catch {
        return setPhase("none");
      }
      setMeta({ id: String(p.id), title: String(p.title ?? ""), back: String(p.back ?? "") });
      setPhase("working");
      let r: Result;
      try {
        const res = await fetch("/api/studio/publish", { method: "POST", headers: { "Content-Type": "application/json" }, body: json });
        if (res.status === 401) return setPhase("login");
        r = await res.json();
      } catch {
        r = { ok: false, code: "site", error: "אין חיבור לאתר. אפשר לנסות שוב." };
      }
      if (r.ok || r.code !== "site") localStorage.removeItem(KEY);
      setResult(r);
      setPhase("done");
    })();
  }, []);

  const back = meta && result ? backLink(meta, result) : null;
  const rows: [string, string][] = result
    ? result.ok
      ? [
          ["שמירת הפוסט והתמונות", !result.images ? "✓" : result.images === 1 ? "✓ תמונה אחת" : `✓ ${result.images} תמונות`],
          ["דפי גמרא", result.pages ? `✓ ${result.pages} דפים` : "–"],
          ["פרסום באתר, פוסט מקוצר וסטטוס", "✓"],
          ["מייל לאבי", result.mail === "sent" ? "✓ נשלח" : result.mail === "failed" ? "✗ לא נשלח" : "– לא מוגדר"],
        ]
      : [
          ["העלאה לאתר", "✗ נכשלה"],
          ["מייל לאבי", "– לא נשלח"],
        ]
    : [];

  return (
    <main className={styles.wrap} dir="rtl">
      <h1>העלאה מהסטודיו</h1>
      {meta?.title && <p className={styles.title}>{meta.title}</p>}
      {phase === "loading" && <p>רגע…</p>}
      {phase === "none" && <p className={styles.bad}>לא הגיע פוסט מהסטודיו. אפשר לחזור לסטודיו וללחוץ שוב &quot;להעלות לאתר&quot;.</p>}
      {phase === "login" && (
        <div className={styles.box}>
          <p>צריך להיכנס לאתר פעם אחת בטלפון הזה. אחרי הכניסה ההעלאה תמשיך לבד.</p>
          <a className={styles.btn} href="/login?next=/studio/receive">כניסה לאתר</a>
        </div>
      )}
      {phase === "working" && (
        <div className={styles.box} aria-live="polite">
          <p><span className={styles.dot} />מעלה את הפוסט: שומר, מביא דפי גמרא, מפרסם ושולח מייל. זה לוקח פחות מדקה.</p>
          <p><strong>לא לסגור את העמוד.</strong> בסוף יופיע כאן מה עלה, וכפתור &quot;חזרה לסטודיו&quot; שמעביר את הסטטוס לסטודיו.</p>
        </div>
      )}
      {phase === "done" && result && (
        <>
          <ul className={styles.list}>
            {rows.map(([t, s]) => (
              <li key={t}><span>{t}</span><span>{s}</span></li>
            ))}
          </ul>
          <p className={result.ok ? styles.ok : styles.bad} role="status">
            {result.ok
              ? result.code === "already" ? "הפוסט כבר היה באתר." : result.mail === "failed" ? "הפוסט באתר, אבל המייל לא נשלח." : "הפוסט באתר."
              : result.error || "ההעלאה נכשלה."}
          </p>
          {back ? <a className={styles.btn} href={back}>חזרה לסטודיו</a> : <p>אפשר לחזור לסטודיו.</p>}
          {result.ok && result.url && <a className={styles.link} href={result.url}>לצפייה בפוסט באתר</a>}
        </>
      )}
    </main>
  );
}
