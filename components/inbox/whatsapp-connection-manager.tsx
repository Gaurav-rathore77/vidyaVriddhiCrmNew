"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Link2, LoaderCircle, Phone, PlugZap, RefreshCw, Unplug } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { loadFacebookSdk, type FacebookSdk } from "@/lib/whatsapp/facebook-sdk";

type AccountRow = {
  id: string;
  business_account_id: string;
  phone_number_id: string;
  display_phone_number: string;
  verified_name: string | null;
  connection_status: string;
  token_expires_at: string | null;
  created_at: string;
};

type EmbeddedAssets = { wabaId?: string; phoneNumberId?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

/** Embedded Signup v4 sends waba_id; v5 sends messaging_account_ids[0]. */
function firstStringValue(value: unknown): string | undefined {
  return Array.isArray(value) ? value.map(stringValue).find(Boolean) : undefined;
}

function isFacebookOrigin(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname;
    return hostname === "facebook.com" || hostname.endsWith(".facebook.com");
  } catch {
    return false;
  }
}

function statusClass(status: string): string {
  if (status === "connected") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "pending") return "border-amber-200 bg-amber-50 text-amber-700";
  if (status === "error") return "border-rose-200 bg-rose-50 text-rose-700";
  if (status === "expired") return "border-orange-200 bg-orange-50 text-orange-700";
  return "border-slate-200 bg-slate-50 text-slate-600";
}

export function WhatsAppConnectionManager({ canManage }: { canManage: boolean }) {
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [signupReady, setSignupReady] = useState(false);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pinDialog, setPinDialog] = useState<{ accountId: string; phoneNumber: string } | null>(null);
  const [pin, setPin] = useState("");
  const [registering, setRegistering] = useState(false);

  const stateRef = useRef<string | null>(null);
  const configIdRef = useRef<string | null>(null);
  const codeRef = useRef<string | null>(null);
  const assetsRef = useRef<EmbeddedAssets | null>(null);
  const fbRef = useRef<FacebookSdk | null>(null);
  const flowActiveRef = useRef(false);
  const submittingRef = useRef(false);
  const assetsWaitTimerRef = useRef<number | null>(null);

  const clearAssetsWaitTimer = useCallback(() => {
    if (assetsWaitTimerRef.current) {
      clearTimeout(assetsWaitTimerRef.current);
      assetsWaitTimerRef.current = null;
    }
  }, []);

  const loadAccounts = useCallback(async () => {
    try {
      const response = await fetch("/api/whatsapp/accounts", { cache: "no-store" });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Could not load WhatsApp connections.",
        );
      }
      setAccounts(isRecord(payload) && Array.isArray(payload.data) ? payload.data as AccountRow[] : []);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load WhatsApp connections.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(loadAccounts);
  }, [loadAccounts]);

  const prepareSignup = useCallback(async () => {
    if (!canManage) return;
    setSignupReady(false);
    try {
      const response = await fetch("/api/whatsapp/onboarding/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Could not prepare Embedded Signup.",
        );
      }
      const data = isRecord(payload) && isRecord(payload.data) ? payload.data : {};
      const state = stringValue(data.state);
      const appId = stringValue(data.appId);
      const configId = stringValue(data.configId);
      const version = stringValue(data.graphApiVersion);
      if (!state || !appId || !configId || !version) {
        throw new Error("The server returned an incomplete Embedded Signup configuration.");
      }
      stateRef.current = state;
      configIdRef.current = configId;
      fbRef.current = await loadFacebookSdk(appId, version);
      setSignupReady(true);
    } catch (cause) {
      setSignupReady(false);
      const message = cause instanceof Error ? cause.message : "Could not prepare Embedded Signup.";
      setStatusMessage(message);
      toast.error(message);
    }
  }, [canManage]);

  useEffect(() => {
    if (canManage) void Promise.resolve().then(prepareSignup);
  }, [canManage, prepareSignup]);

  const maybeComplete = useCallback(async () => {
    const code = codeRef.current;
    const assets = assetsRef.current;
    const state = stateRef.current;
    if (!code || !assets?.wabaId || !assets.phoneNumberId || !state || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    clearAssetsWaitTimer();
    setStatusMessage("Connecting your WhatsApp number securely…");
    try {
      const response = await fetch("/api/whatsapp/onboarding/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          state,
          code,
          wabaId: assets.wabaId,
          phoneNumberId: assets.phoneNumberId,
        }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Could not complete WhatsApp onboarding.",
        );
      }
      const data = isRecord(payload) && isRecord(payload.data) ? payload.data : {};
      const account = isRecord(data.account) ? data.account : {};
      const phoneNumber = typeof account.displayPhoneNumber === "string"
        ? account.displayPhoneNumber
        : "WhatsApp number";
      flowActiveRef.current = false;
      setConnecting(false);
      setStatusMessage(`Connected ${phoneNumber}.`);
      toast.success("WhatsApp number connected.");
      await loadAccounts();
      if (data.registrationRequired === true && typeof account.id === "string") {
        setPinDialog({ accountId: account.id, phoneNumber });
      }
      void prepareSignup();
    } catch (cause) {
      flowActiveRef.current = false;
      setConnecting(false);
      const message = cause instanceof Error ? cause.message : "Could not complete WhatsApp onboarding.";
      setStatusMessage(message);
      toast.error(message);
      void prepareSignup();
    } finally {
      submittingRef.current = false;
    }
  }, [clearAssetsWaitTimer, loadAccounts, prepareSignup]);

  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      let data: unknown = event.data;
      if (typeof data === "string") {
        try {
          data = JSON.parse(data);
        } catch {
          return;
        }
      }
      if (!isRecord(data) || data.type !== "WA_EMBEDDED_SIGNUP") return;
      const eventName = typeof data.event === "string" ? data.event : "";
      const payload = isRecord(data.data) ? data.data : {};

      if (!flowActiveRef.current || !isFacebookOrigin(event.origin)) {
        console.warn("[whatsapp-embedded-signup] ignored message", {
          origin: event.origin,
          event: eventName,
          active: flowActiveRef.current,
        });
        return;
      }

      if (eventName === "FINISH" || eventName === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") {
        clearAssetsWaitTimer();
        assetsRef.current = {
          wabaId: stringValue(payload.waba_id) ?? firstStringValue(payload.messaging_account_ids),
          phoneNumberId: stringValue(payload.phone_number_id),
        };
        if (!assetsRef.current.wabaId || !assetsRef.current.phoneNumberId) {
          console.warn("[whatsapp-embedded-signup] missing account IDs", {
            origin: event.origin,
            event: eventName,
            payloadKeys: Object.keys(payload),
          });
        }
        void maybeComplete();
        return;
      }
      if (eventName === "CANCEL") {
        clearAssetsWaitTimer();
        flowActiveRef.current = false;
        setConnecting(false);
        setStatusMessage("Embedded Signup was cancelled before completion.");
        return;
      }
      if (eventName === "ERROR") {
        clearAssetsWaitTimer();
        flowActiveRef.current = false;
        setConnecting(false);
        const errorCode = typeof payload.error_code === "number" ? ` (code ${payload.error_code})` : "";
        setStatusMessage(`Meta reported an Embedded Signup error${errorCode}. Nothing was connected.`);
      }
    }
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, [clearAssetsWaitTimer, maybeComplete]);

  function connect() {
    if (!canManage || connecting) return;
    const fb = fbRef.current;
    const configId = configIdRef.current;
    if (!fb || !configId) {
      setStatusMessage("Meta signup is still preparing. Try again in a moment.");
      return;
    }

    clearAssetsWaitTimer();
    setConnecting(true);
    setError(null);
    setStatusMessage("Opening Meta Embedded Signup…");
    codeRef.current = null;
    assetsRef.current = null;
    flowActiveRef.current = true;

    const overallTimeout = window.setTimeout(() => {
      if (!flowActiveRef.current || submittingRef.current) return;
      clearAssetsWaitTimer();
      flowActiveRef.current = false;
      setConnecting(false);
      setStatusMessage("Embedded Signup did not complete. Reopen it and click Finish on the final Meta screen.");
    }, 120_000);
    assetsWaitTimerRef.current = overallTimeout;

    try {
      // Must stay inside the click gesture or browsers block the Meta popup.
      fb.login((loginResponse) => {
        if (loginResponse.authResponse?.code) {
          codeRef.current = loginResponse.authResponse.code;
          setStatusMessage("Meta authorized the business. Confirming account…");
          void maybeComplete();
          // Meta must also post WA_EMBEDDED_SIGNUP with waba_id and phone_number_id.
          // If that message never arrives, fail clearly instead of spinning forever.
          clearAssetsWaitTimer();
          assetsWaitTimerRef.current = window.setTimeout(() => {
            if (!flowActiveRef.current || submittingRef.current || assetsRef.current) return;
            clearTimeout(overallTimeout);
            flowActiveRef.current = false;
            setConnecting(false);
            const message = "Meta authorized the business but did not return the WhatsApp account ID. "
              + `Verify https://${window.location.host} in Meta App → Facebook Login for Business, check the Embedded Signup launch config version, and see the browser console for the ignored message details.`;
            setStatusMessage(message);
            toast.error(message);
            void prepareSignup();
          }, 25_000);
        } else {
          clearAssetsWaitTimer();
          clearTimeout(overallTimeout);
          flowActiveRef.current = false;
          setConnecting(false);
          setStatusMessage("Embedded Signup was cancelled.");
        }
      }, {
        config_id: configId,
        response_type: "code",
        override_default_response_type: true,
        extras: { setup: {} },
      });
    } catch (cause) {
      flowActiveRef.current = false;
      setConnecting(false);
      const message = cause instanceof Error ? cause.message : "Could not open Embedded Signup.";
      setStatusMessage(message);
      toast.error(message);
    }
  }

  async function disconnect(account: AccountRow) {
    if (!canManage || busyAccountId) return;
    if (!window.confirm(`Disconnect ${account.display_phone_number}? Conversation history will be kept.`)) {
      return;
    }
    setBusyAccountId(account.id);
    try {
      const response = await fetch(`/api/whatsapp/accounts/${account.id}`, { method: "DELETE" });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Could not disconnect the WhatsApp number.",
        );
      }
      toast.success("WhatsApp number disconnected.");
      await loadAccounts();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not disconnect the WhatsApp number.");
    } finally {
      setBusyAccountId(null);
    }
  }

  async function registerNumber() {
    if (!pinDialog || !/^\d{6}$/.test(pin)) {
      toast.error("Enter the 6-digit WhatsApp registration PIN.");
      return;
    }
    setRegistering(true);
    try {
      const response = await fetch(`/api/whatsapp/accounts/${pinDialog.accountId}/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Could not register the WhatsApp number.",
        );
      }
      toast.success("WhatsApp number registered.");
      setPinDialog(null);
      setPin("");
      await loadAccounts();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not register the WhatsApp number.");
    } finally {
      setRegistering(false);
    }
  }

  return (
    <Card className="rounded-2xl border-border/80 shadow-sm">
      <CardHeader className="flex flex-col gap-3 border-b sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <PlugZap className="h-4 w-4 text-primary" />
            WhatsApp connection
          </CardTitle>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Connect a WhatsApp Business Account with Meta Embedded Signup. Tokens are encrypted server-side.
          </p>
        </div>
        <Button
          size="sm"
          className="h-8 text-[11px]"
          onClick={connect}
          disabled={!canManage || connecting || !signupReady}
          title={canManage ? undefined : "Only workspace owners and admins can connect numbers."}
        >
          {connecting || (!signupReady && canManage)
            ? <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />
            : <Link2 className="mr-1.5 h-3.5 w-3.5" />}
          {connecting ? "Connecting…" : signupReady ? "Connect WhatsApp" : "Preparing…"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 p-4">
        {statusMessage && (
          <p className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-[10px] text-slate-700">
            {statusMessage}
          </p>
        )}
        {error && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[10px] text-rose-800">
            <span>{error}</span>
            <Button variant="link" size="sm" className="h-auto p-0 text-[10px] text-rose-800" onClick={() => void loadAccounts()}>
              Retry
            </Button>
          </div>
        )}

        {loading ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            Loading connected numbers…
          </p>
        ) : accounts.length === 0 ? (
          <p className="rounded-xl border border-dashed p-4 text-center text-xs text-muted-foreground">
            No WhatsApp number is connected to this workspace.
          </p>
        ) : (
          <div className="space-y-2">
            {accounts.map((account) => (
              <div key={account.id} className="rounded-xl border border-slate-200 px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                    <Phone className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-slate-800">
                      {account.display_phone_number}
                    </p>
                    <p className="truncate text-[9px] text-slate-500">
                      {account.verified_name ?? "WhatsApp Business"} · WABA {account.business_account_id}
                    </p>
                  </div>
                  <Badge variant="outline" className={`text-[8px] font-bold uppercase ${statusClass(account.connection_status)}`}>
                    {account.connection_status}
                  </Badge>
                  {canManage && account.connection_status !== "disconnected" && (
                    <>
                      {account.connection_status !== "connected" && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7 text-[10px]"
                          onClick={() => setPinDialog({ accountId: account.id, phoneNumber: account.display_phone_number })}
                        >
                          Register number
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 text-[10px] text-rose-700 hover:bg-rose-50"
                        onClick={() => void disconnect(account)}
                        disabled={busyAccountId === account.id}
                      >
                        {busyAccountId === account.id
                          ? <LoaderCircle className="mr-1 h-3 w-3 animate-spin" />
                          : <Unplug className="mr-1 h-3 w-3" />}
                        Disconnect
                      </Button>
                    </>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-slate-400">
                  <span>Phone number ID: {account.phone_number_id}</span>
                  {account.token_expires_at && (
                    <span>Token expires {new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(account.token_expires_at))}</span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <RefreshCw className="h-2.5 w-2.5" />
                    {account.connection_status === "disconnected" ? "Webhook inactive" : "Webhook managed by the CRM"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={Boolean(pinDialog)} onOpenChange={(open) => { if (!open) setPinDialog(null); }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Register WhatsApp number</DialogTitle>
            <DialogDescription className="text-xs">
              Enter the 6-digit two-step verification PIN for {pinDialog?.phoneNumber}. It is sent to Meta once and is not stored by this CRM.
            </DialogDescription>
          </DialogHeader>
          <Input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="6-digit PIN"
            aria-label="WhatsApp registration PIN"
            autoComplete="one-time-code"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPinDialog(null)}>
              Cancel
            </Button>
            <Button onClick={() => void registerNumber()} disabled={registering || pin.length !== 6}>
              {registering && <LoaderCircle className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Register
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
