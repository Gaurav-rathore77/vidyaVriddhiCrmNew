import { notFound } from "next/navigation";
import { AttendanceWorkspace } from "@/components/dashboard/attendance-workspace";
import { FollowUpsWorkspace } from "@/components/dashboard/follow-ups-workspace";
import { IntegrationsWorkspace } from "@/components/dashboard/integrations-workspace";
import { MeetingsWorkspace } from "@/components/dashboard/meetings-workspace";
import { ModuleWorkspace } from "@/components/dashboard/module-workspace";
import { NotificationsWorkspace } from "@/components/dashboard/notifications-workspace";
import { PipelineWorkspace } from "@/components/dashboard/pipeline-workspace";
import { ProductivityWorkspace } from "@/components/dashboard/productivity-workspace";
import { ReportsWorkspace } from "@/components/dashboard/reports-workspace";
import { SettingsWorkspace } from "@/components/dashboard/settings-workspace";
import { TasksWorkspace } from "@/components/dashboard/tasks-workspace";
import { isCrmCollection } from "@/lib/crm/config";

export default async function WorkspacePage({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ search?: string; status?: string; facet_priority?: string; facet_source?: string }>;
}) {
  const [{ section }, { search, status, facet_priority, facet_source }] = await Promise.all([params, searchParams]);

  if (section === "reports") return <ReportsWorkspace />;
  if (section === "settings") return <SettingsWorkspace />;
  if (section === "pipeline") return <PipelineWorkspace />;
  if (section === "follow-ups") return <FollowUpsWorkspace />;
  if (section === "notifications") return <NotificationsWorkspace />;
  if (section === "integrations") return <IntegrationsWorkspace />;
  if (section === "attendance") return <AttendanceWorkspace />;
  if (section === "tasks") return <TasksWorkspace />;
  if (section === "meetings") return <MeetingsWorkspace />;
  if (section === "productivity") return <ProductivityWorkspace />;
  if (!isCrmCollection(section)) notFound();

  const initialFacets = Object.fromEntries(
    Object.entries({ priority: facet_priority, source: facet_source })
      .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0),
  );
  return (
    <ModuleWorkspace
      key={`${section}:${search ?? ""}:${status ?? ""}:${facet_priority ?? ""}:${facet_source ?? ""}`}
      collection={section}
      initialSearch={search ?? ""}
      initialStatus={status}
      initialFacets={initialFacets}
    />
  );
}
