import { NextResponse } from "next/server";
import { requirePortalStudent } from "@/lib/portal/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ctx = await requirePortalStudent();
  if ("error" in ctx) return NextResponse.json({ error: ctx.error }, { status: ctx.status });
  const { student, admin } = ctx;
  const body = await request.json().catch(() => ({} as Record<string, unknown>)) as Record<string, unknown>;
  const meetingId = String(body.meeting_id || "");
  const requestType = body.request_type === "cancel" ? "cancel" : "reschedule";
  if (!meetingId) return NextResponse.json({ error: "meeting_id is required." }, { status: 400 });
  // verify ownership
  const { data: meeting } = await admin.from("meetings").select("id").eq("id", meetingId).eq("student_id", student.studentId).eq("organization_id", student.organizationId).maybeSingle();
  if (!meeting) return NextResponse.json({ error: "Meeting not found." }, { status: 404 });
  const { data, error } = await admin.from("meeting_requests").insert({
    organization_id: student.organizationId,
    student_id: student.studentId,
    meeting_id: meetingId,
    request_type: requestType,
    requested_start_at: body.requested_start_at || null,
    requested_end_at: body.requested_end_at || null,
    note: body.note ? String(body.note) : null,
    status: "pending",
  }).select("*").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ data }, { status: 201 });
}
