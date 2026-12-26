import { redirect } from "next/navigation";
import { getPortalStudent } from "@/lib/portal/server";
import { PortalDashboard } from "@/components/portal/portal-dashboard";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function PortalPage() {
  const supabase = await createClient();
  const { data: { user } } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  if (!user) redirect("/portal/login");
  const student = await getPortalStudent();
  if (!student) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="max-w-md rounded-xl border bg-white p-6 text-center">
          <h1 className="text-xl font-semibold">Portal access not activated</h1>
          <p className="mt-2 text-sm text-slate-600">This account is signed in but is not linked to a student portal profile. Please contact the VVCRM office.</p>
          <form action="/api/portal/logout" method="post" className="mt-4"><button className="text-sm text-primary underline">Sign out</button></form>
        </div>
      </div>
    );
  }
  return <PortalDashboard />;
}
