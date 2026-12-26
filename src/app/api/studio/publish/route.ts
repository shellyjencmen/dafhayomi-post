import { NextResponse, type NextRequest } from "next/server";
import { revalidatePath } from "next/cache";
import { getOwner } from "@/lib/supabase-server";
import { publishFromStudio, StudioError, type StudioPayload } from "@/lib/studio/publish";

// Called by /studio/receive with the post the studio sent in its link. Owner only.
export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!(await getOwner())) return NextResponse.json({ ok: false, code: "auth", error: "נדרשת כניסה לאתר." }, { status: 401 });
  let payload: StudioPayload;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ ok: false, code: "data", error: "הקישור מהסטודיו לא תקין. אפשר לשלוח שוב מהסטודיו." }, { status: 400 });
  }
  try {
    const result = await publishFromStudio(payload, request.nextUrl.origin);
    revalidatePath("/");
    if (result.slug) revalidatePath(`/posts/${result.slug}`);
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof StudioError) return NextResponse.json({ ok: false, code: e.code, error: e.message });
    console.error("studio publish crashed", e);
    return NextResponse.json({ ok: false, code: "site", error: "תקלה באתר. אפשר לנסות שוב." }, { status: 500 });
  }
}
