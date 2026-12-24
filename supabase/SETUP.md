# Vidyavriddhi CRM — Supabase setup

The CRM uses Supabase Auth, its PostgreSQL database through the Supabase Data API, and a private Storage bucket. Browser requests use the project URL and publishable key; `DATABASE_URL` is not required at runtime. CRM records are scoped to an organization and its authenticated members with row-level security.

## Connect a project

1. Open **SQL Editor** in the Supabase project whose URL is configured in `.env`.
2. Open [`schema.sql`](./schema.sql), copy its complete contents, paste them into a new SQL Editor query, and run it. This creates the eight CRM tables, indexes, initial RLS policies, timestamp triggers, and private `student-documents` bucket.
3. Apply [`20261023000000_multi_tenant_crm.sql`](./migrations/20261023000000_multi_tenant_crm.sql) in the SQL Editor. This data-preserving migration creates organizations and invitations, backfills each existing account and its records into an organization, installs organization-scoped RLS and Storage policies, and adds server-side search and analytics indexes.
4. Open [`automation.sql`](./automation.sql) and run it too. This installs the daily CRM automation job (see [Scheduled automation](#scheduled-automation)).
5. In **Project Settings → API**, ensure the matching Project URL and publishable key are configured in `.env.local`:

   ```dotenv
   NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
   ```

6. To enable team invitations, configure the Supabase service-role key only on the server:

   ```dotenv
   SUPABASE_SERVICE_ROLE_KEY=your-server-only-service-role-key
   ```

   Do not prefix this variable with `NEXT_PUBLIC_`. Configure Supabase Auth email delivery before sending invitations.
7. Restart the Next.js server, open `/login`, and create an account. New accounts receive a private organization; invited accounts join the inviting organization. If email confirmation is enabled in Supabase Auth, confirm the message before signing in.
8. Open `/settings`. The connection should report active after the schema and migration are applied and the signed-in account can read its workspace.

Do not put a Supabase secret/service-role key in the browser, a `NEXT_PUBLIC_` variable, or this file. Never commit `.env.local`.

## Tables and access control

The SQL creates leads, student profiles, follow-ups, colleges, applications, documents, payments, and activities. The migration adds `organization_id` and membership roles while preserving the original `user_id` creator for audit history. Existing users and records are assigned to organizations without deleting data. New accounts receive a workspace automatically; workspace owners and admins can invite new email addresses from Settings. Each API request verifies the signed-in user and active organization, while RLS verifies membership directly in PostgreSQL.

Student documents are stored in the private `student-documents` bucket under an organization folder. The UI uploads PDFs and common image types (up to 10 MB), stores only the object path in the database, and creates a signed link that expires after 60 seconds when a counsellor previews a document. Legacy per-user paths remain available to members of the original owner's organization.

## Large workspaces

CRM lists use indexed keyset pagination (50 rows per request; API maximum 100), organization-scoped filters, and PostgreSQL full-text search. Dashboard and report totals are calculated by a database aggregate rather than by counting only the rows currently loaded in the browser. Leads and students can be imported from validated CSV files in batches of 100, with a 10,000-row/10 MB limit per upload. Larger migrations should use a controlled server-side import job rather than a browser upload.

The migration and indexes make the application tenant-aware and avoid downloading full tables. They do not certify that a particular Supabase plan can sustain 100,000 concurrent team members: that requires plan sizing, workload/load testing, connection and rate-limit planning, and monitoring in the target Supabase project.

Before applying the organization migration to a live project, take a database backup and test it against a staging copy. Backfilling `organization_id` and building search indexes can scan/rewrite existing tables and take locks; schedule the change for an appropriate maintenance window for large production datasets.

## WhatsApp Cloud API backend

The backend now includes a server-only Meta WhatsApp Cloud API service (`lib/whatsapp/`) and a signed webhook at `/api/webhooks/whatsapp`. The older `/api/whatsapp/webhook` route remains for compatibility. It supports text, approved template, and media messages, secure media lookup/download, account details, connection validation, timeouts, bounded retries, and structured logs. The Inbox UI reads real organization-scoped conversations and messages from Supabase; it no longer uses mock data in the production flow.

### 1. Apply the inbox migration

After `schema.sql` and the multi-tenant migration, run:

```text
supabase/migrations/20261224000000_whatsapp_shared_inbox.sql
supabase/migrations/20261224000001_whatsapp_webhook_recovery.sql
supabase/migrations/20261224000002_whatsapp_inbox_runtime.sql
supabase/migrations/20261224000003_whatsapp_media_messaging.sql
supabase/migrations/20261224000004_whatsapp_team_inbox_audit.sql
supabase/migrations/20261224000005_whatsapp_templates_automation.sql
```

The first adds the WhatsApp account, contact, conversation, message, note, webhook-event, and template tables with organization-scoped RLS. The second adds retry metadata and a normalized event payload for durable webhook recovery. The third adds the 24-hour customer-service-window timestamps, conversation previews, and contact opt-in state used by the live Inbox. The fourth adds private `whatsapp-media` storage, organization-scoped storage policies, and media metadata columns. The fifth adds a database-level audit trail for conversation assignment and status changes. The sixth extends template metadata and adds deduplicated WhatsApp automation rules and execution logs. None changes or deletes existing CRM tables.

### Team inbox roles

- `owner` and `admin` can view and manage every conversation in their organization, reassign or unassign any conversation, and close or reopen any conversation.
- `member` (sales executive) can claim an unassigned conversation, manage their own assigned conversations, and add internal notes.
- Every API request still resolves the active organization from the signed-in user's membership; a client-supplied tenant ID is never trusted.
- Internal notes are stored separately from messages and are never sent to WhatsApp.

### 2. Configure server-only variables

Add these to `.env` (never use a `NEXT_PUBLIC_` prefix for secrets):

```dotenv
META_APP_ID=
META_APP_SECRET=
META_GRAPH_API_VERSION=
META_WEBHOOK_VERIFY_TOKEN=
META_WEBHOOK_URL=https://your-domain.example/api/webhooks/whatsapp
WHATSAPP_CREDENTIAL_ENCRYPTION_KEY=
SUPABASE_SERVICE_ROLE_KEY=
```

`WHATSAPP_CREDENTIAL_ENCRYPTION_KEY` must be 32 bytes, base64 or 64 hex characters. Generate it with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Access tokens are stored only as AES-256-GCM ciphertext in `whatsapp_accounts`; the encryption key must stay in a server-side secret manager. Never store a plaintext permanent token, and never send a token to the browser.

### 3. Configure the Meta app

1. Create or open a Meta business app and add the WhatsApp product.
2. Confirm you are a **Tech Provider** (or Solution Partner) and accept the relevant Meta terms.
3. In **Facebook Login for Business → Settings → Client OAuth settings**, enable JavaScript SDK login, web OAuth, HTTPS enforcement and strict redirect URIs. Add every Embedded Signup domain, including staging, to **Allowed domains** and **Valid OAuth redirect URIs**.
4. In **Facebook Login for Business → Configurations**, create a configuration with the **Embedded Signup** (v4) login variation and the Cloud API product. Copy its configuration ID into `META_ES_CONFIG_ID`.
5. Request **advanced access** for `whatsapp_business_management` and `whatsapp_business_messaging` through App Review. Embedded Signup cannot onboard customers in live mode without the required advanced access.
6. Set the webhook callback URL to `META_WEBHOOK_URL` and the verify token to `META_WEBHOOK_VERIFY_TOKEN`. Subscribe to the `messages` and `account_update` webhook fields.
7. Copy the app ID and app secret into the server-only variables. Never put the app secret in browser code.
8. Complete business verification and ensure each onboarded customer adds a payment method before production messaging.

### 4. Connect a tenant account

Workspace owners/admins use **Settings → WhatsApp connection → Connect WhatsApp**. The browser runs Meta Embedded Signup v4, then `POST /api/whatsapp/onboarding/complete` exchanges the code server-side, verifies the WABA and phone number through Meta, subscribes the app to webhooks, and stores the encrypted business token. The frontend-supplied WABA/phone IDs are only hints and are never trusted without a successful Meta API verification.

If a number is not yet registered for Cloud API, the connection is saved as pending and an admin completes registration with a 6-digit WhatsApp two-step verification PIN. The CRM sends that PIN to Meta and does not store it. Use `META_ES_CONFIG_ID` only after the Tech Provider, App Review and domain requirements above are satisfied.

### 5. Operational notes

- Meta accepts a send request separately from delivery. The API returns a `wamid`; delivery/read/failed statuses arrive through the webhook.
- Media URLs expire after about five minutes. Fetch and store media promptly in private storage; never return the temporary URL to the browser.
- Respect opt-in, the 24-hour customer service window, approved templates, and Meta messaging limits.
- Use the `wa.me` draft on a lead row as a fallback when no WhatsApp account is connected.
- The webhook persists a normalized event, acknowledges Meta quickly, and processes it with Next.js `after()`. Failed or stale events can be retried by a workspace owner/admin through `POST /api/webhooks/whatsapp/recover`.
- See `docs/whatsapp-webhook-testing.md` for signed test payloads and verification steps. Use the Meta test number or a staging tenant; never inject simulated messages into production.
- Realtime inbox updates use Socket.IO through the custom `server.ts`. See `docs/whatsapp-realtime.md` for authentication, rooms, deployment requirements, and isolation tests.

### Backup and recovery

- Enable Supabase daily backups and point-in-time recovery for the production project, and test a restore into a separate project regularly.
- Back up the `student-documents` and `whatsapp-media` Storage buckets separately; database backups do not include Storage objects.
- Keep `WHATSAPP_CREDENTIAL_ENCRYPTION_KEY` in a durable secret manager. Losing it makes stored WhatsApp tokens unrecoverable and requires reconnecting each number through Embedded Signup.
- Preserve `whatsapp_webhook_events`, `whatsapp_messages`, `whatsapp_conversation_audit` and `whatsapp_automation_logs` according to the workspace retention policy.
- Document a recovery runbook for: restoring the database, restoring Storage, rotating the encryption key, reconnecting WABAs and replaying failed webhook events.
- A restore should be verified with tenant-isolation queries before the CRM is reopened.

The current implementation has not been exercised against a live Meta test number in this environment because no Meta credentials or phone-number ID are configured. Unit tests use a mocked Graph API.

## Scheduled automation

[`automation.sql`](./automation.sql) installs a `pg_cron` job that runs `public.run_crm_automations()` every day at **01:15 UTC** (about 06:45 IST). It:

* scores active leads and escalates priority when intent is high,
* marks overdue fees and escalates follow-ups that are more than two days late,
* creates first-contact, hot-lead, stale-lead, fee, document, and application tasks,
* keeps each lead's next follow-up date aligned with its earliest open task.

Every insert skips contacts that already have an open follow-up.

* Run it manually with `select * from public.run_crm_automations();`.
* The scheduled job works even when nobody has the CRM open.
* If `pg_cron` is unavailable, enable it under **Database → Extensions**, then run `automation.sql` again.
* To change the schedule, edit the cron expression in `automation.sql` and re-run the file.
* `automation.sql` also adds the `lead_score` column, so run it even if you are not enabling cron yet.

The app also runs event automation immediately through `lib/crm/automation-events.ts`. Saving a record now:

* scores the lead and escalates its priority,
* assigns a counsellor round-robin to the least-loaded existing counsellor,
* creates the first contact task and continues a four-step drip on completion,
* advances the lead pipeline from activities, applications, and tuition payments,
* creates a missing-document checklist when an application is created,
* generates a `VV-YYYY-NNNN` receipt number when a fee is marked `Paid`,
* creates the student 360° profile when a lead reaches Admitted,
* syncs the lead's next follow-up date, and closes resolved reminder tasks.

Demo mode runs the same rule set against browser storage after each save.

## Local demo mode

Without both Supabase variables, the dashboard uses clearly-labelled sample data. Changes are stored in the current browser only; uploads are not persisted and demo document previews are unavailable. Configure Supabase before entering real student or payment information.

## Workspace membership troubleshooting

If a signed-in account sees **Workspace database setup is incomplete**, the organization schema is not available to the app. In the Supabase project configured for this app, run `schema.sql` first and then `migrations/20261023000000_multi_tenant_crm.sql` in SQL Editor. Refresh the CRM after both scripts complete. Do not run the organization migration against a different Supabase project.

If the schema is present but the account has no workspace, confirm that the user exists in Supabase Auth and that the organization migration completed successfully. Existing Auth users are backfilled by that migration; new users receive a workspace from the provisioning trigger. For invited team members, verify that the pending invitation email exactly matches the account email.

## Updating schema

The base schema and organization migration are designed to be re-runnable. Apply future production changes through reviewed, versioned migrations and data-preserving `ALTER TABLE` statements instead of dropping live tables.
