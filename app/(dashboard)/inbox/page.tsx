import type { Metadata } from "next";
import { InboxWorkspace } from "@/components/inbox/inbox-workspace";

export const metadata: Metadata = {
  title: "WhatsApp Inbox",
  description: "Shared team inbox for student WhatsApp conversations.",
};

export default function InboxPage() {
  return <InboxWorkspace />;
}
