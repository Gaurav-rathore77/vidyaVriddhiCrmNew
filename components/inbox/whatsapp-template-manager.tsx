"use client";

import { useCallback, useEffect, useState } from "react";
import { LoaderCircle, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { templateVariableCount } from "@/lib/whatsapp/template-status";

type AccountRow = {
  id: string;
  display_phone_number: string;
  verified_name: string | null;
  connection_status: string;
};

type TemplateRow = {
  id: string;
  template_name: string;
  language: string;
  category: string;
  approval_status: string;
  quality_score: string | null;
  rejected_reason: string | null;
  components: unknown;
  last_synced_at: string | null;
};

function statusClass(status: string): string {
  if (status === "approved") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "rejected") return "border-rose-200 bg-rose-50 text-rose-700";
  if (status === "paused") return "border-orange-200 bg-orange-50 text-orange-700";
  if (status === "pending") return "border-amber-200 bg-amber-50 text-amber-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
}

export function WhatsAppTemplateManager({ canManage }: { canManage: boolean }) {
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [accountId, setAccountId] = useState("");
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetch("/api/whatsapp/accounts", { cache: "no-store" })
      .then(async (response) => {
        const payload: unknown = await response.json();
        if (!response.ok) throw new Error("Could not load WhatsApp accounts.");
        const rows = typeof payload === "object" && payload !== null && "data" in payload && Array.isArray(payload.data)
          ? payload.data as AccountRow[]
          : [];
        if (!active) return;
        setAccounts(rows);
        setAccountId(rows[0]?.id ?? "");
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load WhatsApp accounts.");
      })
      .finally(() => {
        if (active) setLoadingAccounts(false);
      });
    return () => { active = false; };
  }, []);

  const loadTemplates = useCallback(async () => {
    if (!accountId) return;
    setLoadingTemplates(true);
    setError(null);
    try {
      const response = await fetch(`/api/whatsapp/templates?accountId=${encodeURIComponent(accountId)}`, {
        cache: "no-store",
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof payload === "object" && payload !== null && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Could not load templates.",
        );
      }
      const rows = typeof payload === "object" && payload !== null && "data" in payload && Array.isArray(payload.data)
        ? payload.data as TemplateRow[]
        : [];
      setTemplates(rows);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load templates.");
    } finally {
      setLoadingTemplates(false);
    }
  }, [accountId]);

  useEffect(() => {
    void Promise.resolve().then(loadTemplates);
  }, [loadTemplates]);

  async function syncTemplates() {
    if (!accountId || syncing) return;
    setSyncing(true);
    setError(null);
    try {
      const response = await fetch("/api/whatsapp/templates/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof payload === "object" && payload !== null && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Could not sync templates from Meta.",
        );
      }
      const synced = typeof payload === "object" && payload !== null && "data" in payload
        && typeof payload.data === "object" && payload.data !== null && "synced" in payload.data
        ? Number(payload.data.synced)
        : 0;
      toast.success(`Synced ${synced} template${synced === 1 ? "" : "s"} from Meta.`);
      await loadTemplates();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not sync templates.";
      setError(message);
      toast.error(message);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <Card className="rounded-2xl border-border/80 shadow-sm">
      <CardHeader className="flex flex-col gap-3 border-b sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-base">WhatsApp templates</CardTitle>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Synced from Meta. Only templates Meta marks as approved can be sent.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={accountId} onValueChange={(value) => setAccountId(value ?? "")}>
            <SelectTrigger className="h-8 min-w-44 text-[11px]" aria-label="WhatsApp account">
              <SelectValue placeholder="Choose a number" />
            </SelectTrigger>
            <SelectContent>
              {accounts.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  {account.display_phone_number}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="sm"
            variant="outline"
            className="h-8 text-[11px]"
            onClick={() => void syncTemplates()}
            disabled={!canManage || !accountId || syncing}
            title={canManage ? undefined : "Only workspace owners and admins can sync templates."}
          >
            {syncing
              ? <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
            Sync from Meta
          </Button>
        </div>
      </CardHeader>
      <CardContent className="p-4">
        {loadingAccounts ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            Loading WhatsApp numbers…
          </p>
        ) : accounts.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
            No WhatsApp number is connected to this workspace.
          </p>
        ) : loadingTemplates ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            Loading templates…
          </p>
        ) : error ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <span>{error}</span>
            <Button variant="link" size="sm" className="h-auto p-0 text-xs text-rose-800" onClick={() => void loadTemplates()}>
              Retry
            </Button>
          </div>
        ) : templates.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
            No templates synced yet. Use “Sync from Meta” after configuring the WhatsApp account.
          </p>
        ) : (
          <div className="space-y-2">
            {templates.map((template) => {
              const variables = templateVariableCount(template.components);
              return (
                <div key={template.id} className="rounded-xl border border-slate-200 px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-800">
                      {template.template_name}
                    </p>
                    <Badge variant="outline" className={`text-[8px] font-bold uppercase ${statusClass(template.approval_status)}`}>
                      {template.approval_status}
                    </Badge>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
                    <span>{template.language}</span>
                    <span className="capitalize">{template.category}</span>
                    {variables > 0 && <span>{variables} variable{variables === 1 ? "" : "s"}</span>}
                    {template.quality_score && <span>Quality: {template.quality_score}</span>}
                    {template.last_synced_at && (
                      <span>
                        Synced {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(template.last_synced_at))}
                      </span>
                    )}
                  </div>
                  {template.rejected_reason && (
                    <p className="mt-1.5 text-[10px] text-rose-700">{template.rejected_reason}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
