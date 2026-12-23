# WhatsApp Cloud API webhook testing

Use these steps with the **Meta test number** or a **staging tenant**. Never inject simulated payloads into a production WhatsApp account or a live customer tenant.

Canonical endpoint:

```text
GET  /api/webhooks/whatsapp
POST /api/webhooks/whatsapp
```

The older `/api/whatsapp/webhook` route remains for compatibility.

## 1. Prerequisites

- `META_APP_SECRET` and `META_WEBHOOK_VERIFY_TOKEN` are set in the server environment.
- `SUPABASE_SERVICE_ROLE_KEY` is set on the server.
- Both migrations have been applied:
  - `supabase/migrations/20261224000000_whatsapp_shared_inbox.sql`
  - `supabase/migrations/20261224000001_whatsapp_webhook_recovery.sql`
- A `whatsapp_accounts` row exists for the tenant with the test phone number’s `phone_number_id`.
- The app is reachable over public HTTPS. For local development use a tunnel such as `ngrok http 3000` or `cloudflared tunnel --url http://localhost:3000`.

## 2. Configure the Meta webhook

In the Meta app dashboard → WhatsApp → Configuration:

- **Callback URL:** `https://<public-host>/api/webhooks/whatsapp`
- **Verify token:** the same value as `META_WEBHOOK_VERIFY_TOKEN`
- **Webhook fields:** subscribe to `messages`

Meta will call the GET endpoint immediately.

## 3. Test GET verification

Correct token:

```powershell
curl.exe "https://<public-host>/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=<verify-token>&hub.challenge=challenge-123"
```

Expected: HTTP `200` with body `challenge-123`.

Wrong token:

```powershell
curl.exe "https://<public-host>/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=challenge-123"
```

Expected: HTTP `403`.

## 4. Send a signed test POST

The signature is HMAC-SHA256 of the **exact raw body** using `META_APP_SECRET`. Do not re-serialize the JSON after signing.

Save this as `scripts/send-test-webhook.mjs` (or run it from a scratch directory) and run it with the server-only environment loaded:

```js
import crypto from "node:crypto";

const appSecret = process.env.META_APP_SECRET;
const webhookUrl = process.env.META_WEBHOOK_URL;
if (!appSecret || !webhookUrl) throw new Error("Set META_APP_SECRET and META_WEBHOOK_URL");

const payload = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "WABA_ID",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            metadata: {
              display_phone_number: "15550000000",
              phone_number_id: "PHONE_NUMBER_ID",
            },
            contacts: [
              { profile: { name: "Test Student" }, wa_id: "919876543210" },
            ],
            messages: [
              {
                from: "919876543210",
                id: "wamid.TEST_TEXT_1",
                timestamp: "1766570000",
                text: { body: "Hello, I need admission help" },
                type: "text",
              },
            ],
          },
        },
      ],
    },
  ],
};

const rawBody = JSON.stringify(payload);
const signature = `sha256=${crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;

const response = await fetch(webhookUrl, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-hub-signature-256": signature,
  },
  body: rawBody,
});
console.log(response.status, await response.text());
```

Expected: HTTP `200` with an acknowledgement such as:

```json
{ "received": true, "accepted": 1, "duplicates": 0, "ignored": 0 }
```

Then check:

```sql
select event_key, event_type, processing_status, attempt_count, error_summary
from public.whatsapp_webhook_events
order by received_at desc
limit 5;

select whatsapp_message_id, direction, message_type, status, message_timestamp
from public.whatsapp_messages
order by created_at desc
limit 5;
```

Expected:

- One `whatsapp_webhook_events` row with `processing_status = 'processed'`.
- One inbound `whatsapp_messages` row with `whatsapp_message_id = 'wamid.TEST_TEXT_1'` and `status = 'received'`.
- A contact and open conversation were created or reused.

Send the same payload again. Expected: HTTP `200`, `duplicates: 1`, and **no second message row**.

Invalid signature test: change one character in the signature. Expected: HTTP `401` with `Invalid signature`.

## 5. Sample payloads

Replace placeholder IDs with the test account’s values. Keep the same signing procedure.

### Inbound text message

```json
{
  "object": "whatsapp_business_account",
  "entry": [{
    "id": "WABA_ID",
    "changes": [{
      "field": "messages",
      "value": {
        "messaging_product": "whatsapp",
        "metadata": { "display_phone_number": "15550000000", "phone_number_id": "PHONE_NUMBER_ID" },
        "contacts": [{ "profile": { "name": "Test Student" }, "wa_id": "919876543210" }],
        "messages": [{
          "from": "919876543210",
          "id": "wamid.TEST_TEXT_1",
          "timestamp": "1766570000",
          "text": { "body": "Hello, I need admission help" },
          "type": "text"
        }]
      }
    }]
  }]
}
```

### Inbound image message

```json
{
  "object": "whatsapp_business_account",
  "entry": [{
    "id": "WABA_ID",
    "changes": [{
      "field": "messages",
      "value": {
        "messaging_product": "whatsapp",
        "metadata": { "display_phone_number": "15550000000", "phone_number_id": "PHONE_NUMBER_ID" },
        "contacts": [{ "profile": { "name": "Test Student" }, "wa_id": "919876543210" }],
        "messages": [{
          "from": "919876543210",
          "id": "wamid.TEST_IMAGE_1",
          "timestamp": "1766570100",
          "type": "image",
          "image": {
            "id": "MEDIA_ID",
            "mime_type": "image/jpeg",
            "sha256": "TEST_SHA256",
            "caption": "My NEET scorecard"
          }
        }]
      }
    }]
  }]
}
```

Expected: the message row stores `media_id = 'MEDIA_ID'` and **does not store a media URL**. The normalized event payload also strips any `url` field.

### Outbound status: delivered

Use a `wamid` that exists in `whatsapp_messages` as an outbound message.

```json
{
  "object": "whatsapp_business_account",
  "entry": [{
    "id": "WABA_ID",
    "changes": [{
      "field": "messages",
      "value": {
        "messaging_product": "whatsapp",
        "metadata": { "display_phone_number": "15550000000", "phone_number_id": "PHONE_NUMBER_ID" },
        "statuses": [{
          "id": "wamid.TEST_OUTBOUND_1",
          "status": "delivered",
          "timestamp": "1766570200",
          "recipient_id": "919876543210"
        }]
      }
    }]
  }]
}
```

Expected: the outbound message’s `status` advances to `delivered`. A later `read` event advances it to `read`. An older `sent` event must **not** downgrade it.

### Outbound status: failed with an error

```json
{
  "object": "whatsapp_business_account",
  "entry": [{
    "id": "WABA_ID",
    "changes": [{
      "field": "messages",
      "value": {
        "messaging_product": "whatsapp",
        "metadata": { "display_phone_number": "15550000000", "phone_number_id": "PHONE_NUMBER_ID" },
        "statuses": [{
          "id": "wamid.TEST_OUTBOUND_1",
          "status": "failed",
          "timestamp": "1766570300",
          "recipient_id": "919876543210",
          "errors": [{
            "code": 131047,
            "title": "Re-engagement required",
            "message": "The customer service window is closed",
            "error_data": { "details": "Use an approved template" }
          }]
        }]
      }
    }]
  }]
}
```

Expected: message `status = 'failed'` and `error_details` contains only sanitized error fields (code, title, message, details), not the raw payload.

## 6. Failed-event recovery

If processing fails, the event row is kept with `processing_status = 'failed'` and an `error_summary`.

As a workspace owner/admin:

```powershell
curl.exe -X POST "https://<public-host>/api/webhooks/whatsapp/recover?limit=25" `
  -H "Cookie: <your Supabase session cookies>"
```

The recovery route:

- Requires an authenticated owner/admin.
- Scopes recovery to the active organization.
- Retries failed events and resets stale `processing` rows older than 15 minutes.
- Returns counts for retried, processed, failed, and skipped events.

## 7. What not to do

- Do not send these payloads to a production WABA or a live customer tenant.
- Do not treat a `200` from the send API as delivered. Delivery comes only from status webhooks.
- Do not store access tokens or raw webhook bodies in logs.
- Do not reuse a production `phone_number_id` for tests.
