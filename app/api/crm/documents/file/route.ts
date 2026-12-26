import { createClient } from "@/lib/supabase/server";
import { getActiveOrganization } from "@/lib/crm/server-organization";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });

  const { searchParams } = new URL(request.url);
  const id = searchParams.get("id");
  if (!id || !z.string().uuid().safeParse(id).success) return Response.json({ error: "Valid document id required." }, { status: 400 });

  const { data: doc } = await supabase.from("documents").select("id,file_path,storage_bucket,organization_id").eq("id", id).eq("organization_id", active.organization.organizationId).maybeSingle();
  if (!doc || !doc.file_path) return Response.json({ error: "Document not found." }, { status: 404 });

  const bucket = doc.storage_bucket || "student-documents";
  const { data, error: signErr } = await supabase.storage.from(bucket).createSignedUrl(doc.file_path, 300);
  if (signErr || !data?.signedUrl) return Response.json({ error: "Could not create secure download link." }, { status: 500 });
  return Response.json({ url: data.signedUrl, expiresInSeconds: 300 });
}

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!supabase) return Response.json({ error: "Supabase is not configured." }, { status: 503 });
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) return Response.json({ error: "Unauthorized." }, { status: 401 });
  const active = await getActiveOrganization(supabase, user.id);
  if ("error" in active) return Response.json({ error: active.error, code: active.code }, { status: active.status });

  const body = await request.json().catch(() => ({}));
  const fileName = String(body?.fileName ?? "document");
  const studentId = z.string().uuid().safeParse(String(body?.studentId ?? "")).success ? String(body.studentId) : "general";
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
  const path = `${active.organization.organizationId}/${studentId}/${Date.now()}-${safeName}`;

  const { data, error: upErr } = await supabase.storage.from("student-documents").createSignedUploadUrl(path);
  if (upErr || !data) return Response.json({ error: "Could not create upload URL." }, { status: 500 });
  return Response.json({ bucket: "student-documents", path, token: data.token, signedUrl: data.signedUrl });
}
