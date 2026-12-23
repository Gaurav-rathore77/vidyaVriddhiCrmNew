"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, Save, Workflow } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type {
  WhatsAppAutomationConfig,
  WhatsAppAutomationRuleKey,
} from "@/lib/whatsapp/automation-catalog";

type AutomationRule = {
  key: WhatsAppAutomationRuleKey;
  title: string;
  description: string;
  enabled: boolean;
  config: WhatsAppAutomationConfig;
};

type AutomationLog = {
  id: string;
  rule_key: string;
  status: string;
  detail: string | null;
  created_at: string;
};

const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MESSAGE_RULES = new Set<WhatsAppAutomationRuleKey>([
  "welcome_message",
  "business_hours_response",
  "away_message",
  "keyword_response",
]);

export function WhatsAppAutomationSettings() {
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [logs, setLogs] = useState<AutomationLog[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch("/api/whatsapp/automation", { cache: "no-store" });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof payload === "object" && payload !== null && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Could not load automation settings.",
        );
      }
      const data = typeof payload === "object" && payload !== null && "data" in payload
        && typeof payload.data === "object" && payload.data !== null
        ? payload.data as Record<string, unknown>
        : {};
      setRules(Array.isArray(data.rules) ? data.rules as AutomationRule[] : []);
      setLogs(Array.isArray(data.logs) ? data.logs as AutomationLog[] : []);
      setCanManage(typeof payload === "object" && payload !== null && "canManage" in payload && payload.canManage === true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load automation settings.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void Promise.resolve().then(load);
  }, []);

  function updateRule(key: WhatsAppAutomationRuleKey, patch: Partial<AutomationRule>) {
    setRules((current) => current.map((rule) => rule.key === key ? { ...rule, ...patch } : rule));
  }

  function updateConfig(key: WhatsAppAutomationRuleKey, patch: WhatsAppAutomationConfig) {
    setRules((current) => current.map((rule) => rule.key === key
      ? { ...rule, config: { ...rule.config, ...patch } }
      : rule));
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const response = await fetch("/api/whatsapp/automation", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rules: rules.map((rule) => ({
            ruleKey: rule.key,
            enabled: rule.enabled,
            config: rule.config,
          })),
        }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof payload === "object" && payload !== null && "error" in payload && typeof payload.error === "string"
            ? payload.error
            : "Could not save automation rules.",
        );
      }
      toast.success("WhatsApp automation rules saved.");
      await load();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not save automation rules.";
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="rounded-2xl border-border/80 shadow-sm">
      <CardHeader className="flex flex-col gap-3 border-b sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Workflow className="h-4 w-4 text-primary" />
            WhatsApp automation
          </CardTitle>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Admin-controlled rules for one-to-one replies, assignment and CRM follow-ups.
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 text-[11px]"
          onClick={() => void save()}
          disabled={!canManage || saving || rules.length === 0}
        >
          {saving ? <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Save className="mr-1.5 h-3.5 w-3.5" />}
          Save rules
        </Button>
      </CardHeader>
      <CardContent className="space-y-4 p-4">
        {loading ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            Loading automation rules…
          </p>
        ) : error ? (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            <span>{error}</span>
            <Button variant="link" size="sm" className="h-auto p-0 text-xs text-rose-800" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : (
          <>
            <div className="grid gap-3 lg:grid-cols-2">
              {rules.map((rule) => (
                <div key={rule.key} className="rounded-xl border border-slate-200 p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-800">{rule.title}</p>
                      <p className="mt-0.5 text-[10px] leading-relaxed text-slate-500">{rule.description}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.enabled}
                      aria-label={`Toggle ${rule.title}`}
                      disabled={!canManage}
                      onClick={() => updateRule(rule.key, { enabled: !rule.enabled })}
                      className={`relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-50 ${rule.enabled ? "bg-[#087b83]" : "bg-slate-200"}`}
                    >
                      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${rule.enabled ? "left-[18px]" : "left-0.5"}`} />
                    </button>
                  </div>

                  <div className="mt-2.5 space-y-2">
                    {MESSAGE_RULES.has(rule.key) && (
                      <textarea
                        value={rule.config.replyText ?? ""}
                        onChange={(event) => updateConfig(rule.key, { replyText: event.target.value })}
                        disabled={!canManage}
                        rows={2}
                        placeholder="Automatic reply text"
                        aria-label={`${rule.title} reply text`}
                        className="w-full resize-y rounded-lg border border-slate-200 px-2.5 py-2 text-[10px] outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-100 disabled:opacity-60"
                      />
                    )}

                    {rule.key === "keyword_response" && (
                      <Input
                        value={(rule.config.keywords ?? []).join(", ")}
                        onChange={(event) => updateConfig(rule.key, {
                          keywords: event.target.value.split(",").map((item) => item.trim()).filter(Boolean),
                        })}
                        disabled={!canManage}
                        placeholder="fees, admission, apply"
                        aria-label="Keyword list"
                        className="h-8 text-[10px]"
                      />
                    )}

                    {rule.key === "business_hours_response" && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-2">
                          <Input
                            type="time"
                            value={rule.config.businessHours?.start ?? "09:00"}
                            onChange={(event) => updateConfig(rule.key, {
                              businessHours: {
                                ...(rule.config.businessHours ?? { start: "09:00", end: "18:00", timezone: "Asia/Kolkata", days: [1, 2, 3, 4, 5] }),
                                start: event.target.value,
                              },
                            })}
                            disabled={!canManage}
                            aria-label="Business hours start"
                            className="h-8 text-[10px]"
                          />
                          <Input
                            type="time"
                            value={rule.config.businessHours?.end ?? "18:00"}
                            onChange={(event) => updateConfig(rule.key, {
                              businessHours: {
                                ...(rule.config.businessHours ?? { start: "09:00", end: "18:00", timezone: "Asia/Kolkata", days: [1, 2, 3, 4, 5] }),
                                end: event.target.value,
                              },
                            })}
                            disabled={!canManage}
                            aria-label="Business hours end"
                            className="h-8 text-[10px]"
                          />
                        </div>
                        <div className="flex flex-wrap gap-1" aria-label="Business days">
                          {DAY_LABELS.map((label, day) => {
                            const days = rule.config.businessHours?.days ?? [1, 2, 3, 4, 5];
                            const active = days.includes(day);
                            return (
                              <button
                                key={label}
                                type="button"
                                disabled={!canManage}
                                aria-pressed={active}
                                onClick={() => updateConfig(rule.key, {
                                  businessHours: {
                                    ...(rule.config.businessHours ?? { start: "09:00", end: "18:00", timezone: "Asia/Kolkata", days: [1, 2, 3, 4, 5] }),
                                    days: active ? days.filter((value) => value !== day) : [...days, day].sort(),
                                  },
                                })}
                                className={`rounded-full border px-2 py-0.5 text-[9px] font-medium disabled:opacity-50 ${active ? "border-teal-200 bg-teal-50 text-teal-700" : "border-slate-200 text-slate-500"}`}
                              >
                                {label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {rule.key === "follow_up_reminder" && (
                      <div className="grid grid-cols-[80px_1fr] gap-2">
                        <Input
                          type="number"
                          min={1}
                          max={720}
                          value={rule.config.followUp?.dueInHours ?? 24}
                          onChange={(event) => updateConfig(rule.key, {
                            followUp: {
                              ...(rule.config.followUp ?? { dueInHours: 24, title: "WhatsApp follow-up", priority: "Medium" }),
                              dueInHours: Number(event.target.value),
                            },
                          })}
                          disabled={!canManage}
                          aria-label="Follow-up due in hours"
                          className="h-8 text-[10px]"
                        />
                        <Input
                          value={rule.config.followUp?.title ?? "WhatsApp follow-up"}
                          onChange={(event) => updateConfig(rule.key, {
                            followUp: {
                              ...(rule.config.followUp ?? { dueInHours: 24, title: "WhatsApp follow-up", priority: "Medium" }),
                              title: event.target.value,
                            },
                          })}
                          disabled={!canManage}
                          aria-label="Follow-up title"
                          className="h-8 text-[10px]"
                        />
                      </div>
                    )}

                    {rule.key === "lead_creation" && (
                      <label className="flex items-center gap-2 text-[10px] text-slate-600">
                        <input
                          type="checkbox"
                          checked={rule.config.leadCreation?.createIfMissing ?? true}
                          onChange={(event) => updateConfig(rule.key, {
                            leadCreation: { createIfMissing: event.target.checked },
                          })}
                          disabled={!canManage}
                          className="h-3.5 w-3.5 accent-[#087b83]"
                        />
                        Create a CRM lead when no phone match exists
                      </label>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div>
              <p className="mb-2 text-[9px] font-bold uppercase tracking-[0.16em] text-slate-400">
                Recent executions
              </p>
              {logs.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-[10px] text-muted-foreground">
                  No automation executions recorded yet.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {logs.map((log) => (
                    <div key={log.id} className="flex items-center gap-2 rounded-lg border border-slate-100 px-2.5 py-1.5 text-[10px]">
                      <Badge
                        variant="outline"
                        className={`text-[8px] font-bold uppercase ${
                          log.status === "sent"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                            : log.status === "failed"
                              ? "border-rose-200 bg-rose-50 text-rose-700"
                              : "border-slate-200 bg-slate-50 text-slate-600"
                        }`}
                      >
                        {log.status}
                      </Badge>
                      <span className="font-medium text-slate-700">{log.rule_key}</span>
                      <span className="min-w-0 flex-1 truncate text-slate-500">{log.detail ?? ""}</span>
                      <span className="shrink-0 text-[9px] text-slate-400">
                        {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(log.created_at))}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
