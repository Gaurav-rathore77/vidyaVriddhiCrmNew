import { NextResponse } from "next/server";
import { requirePortalStudent } from "@/lib/portal/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { student, admin } = ctx;
  const { id } = await params;
  const { data: doc } = await admin.from("documents").select("id,storage_path").eq("id", id).eq("student_id", student.studentId).eq("organization_id", student.organizationId).maybeSingle();
  const row = doc as { id: string; storage_path: string | null } | null;
  if (!row?.storage_path) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const { data, error } = await admin.storage.from("student-documents").createSignedUrl(row.storage_path, 300);
  if (error || !data?.signedUrl) return NextResponse.json({ error: error?.message || "Could not sign URL." }, { status: 500 });
  return NextResponse.json({ url: data.signedUrl });
}
