import {
  LayoutDashboard,
  GraduationCap,
  FileText,
  CreditCard,
  BellRing,
  FileStack,
  Landmark,
  MessageCircle,
  Target,
  TrendingUp,
  Workflow,
  Settings,
  CalendarClock,
  CheckSquare2,
  Video,
  Activity,
  type LucideIcon,
} from "lucide-react";
import type { ModuleKey } from "@/lib/auth/roles";

export type NavItem = { title: string; href: string; icon: LucideIcon; moduleKey: ModuleKey };
export type NavGroup = { label: string; items: NavItem[] };

export const navGroups: NavGroup[] = [
  {
    label: "Workspace",
    items: [{ title: "Dashboard", href: "/dashboard", icon: LayoutDashboard, moduleKey: "dashboard" }],
  },
  {
    label: "Student CRM",
    items: [
      { title: "Leads", href: "/leads", icon: Target, moduleKey: "leads" },
      { title: "WhatsApp Inbox", href: "/inbox", icon: MessageCircle, moduleKey: "inbox" },
      { title: "Pipeline", href: "/pipeline", icon: Workflow, moduleKey: "pipeline" },
      { title: "Students", href: "/students", icon: GraduationCap, moduleKey: "students" },
      { title: "Follow-ups", href: "/follow-ups", icon: BellRing, moduleKey: "follow-ups" },
    ],
  },
  {
    label: "Admissions",
    items: [
      { title: "Colleges", href: "/colleges", icon: Landmark, moduleKey: "colleges" },
      { title: "Applications", href: "/applications", icon: FileText, moduleKey: "applications" },
      { title: "Documents", href: "/documents", icon: FileStack, moduleKey: "documents" },
      { title: "Payments", href: "/payments", icon: CreditCard, moduleKey: "payments" },
    ],
  },
  {
    label: "Team",
    items: [
      { title: "Attendance", href: "/attendance", icon: CalendarClock, moduleKey: "attendance" },
      { title: "Tasks", href: "/tasks", icon: CheckSquare2, moduleKey: "tasks" },
      { title: "Meetings", href: "/meetings", icon: Video, moduleKey: "meetings" },
      { title: "Productivity", href: "/productivity", icon: Activity, moduleKey: "productivity" },
    ],
  },
  {
    label: "Insights",
    items: [
      { title: "Activities", href: "/activities", icon: BellRing, moduleKey: "activities" },
      { title: "Reports", href: "/reports", icon: TrendingUp, moduleKey: "reports" },
    ],
  },
  {
    label: "System",
    items: [{ title: "Settings", href: "/settings", icon: Settings, moduleKey: "settings" }],
  },
];