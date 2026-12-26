import { NextResponse } from "next/server";
import { requirePortalStudent } from "@/lib/portal/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { student, admin } = ctx;
  const { data, error } = await admin
    .from("documents")
    .select("id,name,type,status,application_id,storage_path,created_at,updated_at")
    .eq("student_id", student.studentId)
    .eq("organization_id", student.organizationId)
    .order("updated_at", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data: data ?? [] });
}

export async function POST(request: Request) {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { student, admin } = ctx;
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Invalid form data." }, { status: 400 });
  const file = form.get("file");
  const name = String(form.get("name") || "").trim();
  const type = String(form.get("type") || "Other").trim();
  const applicationId = String(form.get("application_id") || "").trim() || null;
  if (!(file instanceof File) || !file.size) return NextResponse.json({ error: "File is required." }, { status: 400 });
  if (!name) return NextResponse.json({ error: "Document name is required." }, { status: 400 });

  // If applicationId provided, verify ownership.
  if (applicationId) {
    const { data: app } = await admin.from("applications").select("id").eq("id", applicationId).eq("student_id", student.studentId).eq("organization_id", student.organizationId).maybeSingle();
    if (!app) return NextResponse.json({ error: "Invalid application." }, { status: 400 });
  }

  const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const path = `${student.organizationId}/${student.studentId}/${Date.now()}-${safe}`;
  const bytes = Buffer.from(await file.arrayBuffer());
  const { error: upErr } = await admin.storage.from("student-documents").upload(path, bytes, { contentType: file.type || "application/octet-stream", upsert: false });
  if (upErr) return NextResponse.json({ error: `Upload failed: ${upErr.message}` }, { status: 500 });

  const { data, error } = await admin.from("documents").insert({
    organization_id: student.organizationId,
    student_id: student.studentId,
    application_id: applicationId,
    name,
    type,
    status: "Pending",
    storage_path: path,
    uploaded_by: student.authUserId,
  }).select("id,name,type,status,application_id,storage_path,created_at").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data }, { status: 201 });
}
