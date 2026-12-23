This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
# Nexora CRM

> A modern, scalable CRM platform built to help organizations manage customers, leads, sales pipelines, teams, communication, and business operations from a single platform.

Nexora CRM is a SaaS-focused Customer Relationship Management platform designed for modern businesses operating across teams, departments, regions, and markets.

The platform focuses on providing a centralized workspace for managing customer relationships, sales activities, business workflows, team collaboration, reporting, and operational data.

---

## Overview

Nexora CRM is being designed as a multi-tenant SaaS platform where organizations can create their own workspace, manage teams, configure business processes, and securely access their organization's data.

The system is designed with scalability, security, maintainability, and a clean user experience in mind.

### Core Goals

* Centralized customer management
* Lead and opportunity management
* Sales pipeline tracking
* Team and employee management
* Task and activity management
* Communication tracking
* Role-based access control
* Organization-based multi-tenancy
* Analytics and reporting
* Customizable business workflows
* Secure API architecture
* Scalable database architecture
* Internationalization and localization support

---

## Key Features

### Customer Management

Manage the complete customer lifecycle from a centralized dashboard.

* Customer profiles
* Contact information
* Company information
* Customer history
* Notes
* Activities
* Tasks
* Communication history
* Customer segmentation
* Customer status
* Custom fields

---

### Lead Management

Capture, organize, qualify, and convert leads.

* Lead creation
* Lead sources
* Lead status
* Lead scoring
* Lead assignment
* Lead qualification
* Lead conversion
* Lead activity history
* Follow-up reminders
* Lead ownership

---

### Sales Pipeline

Track opportunities through customizable sales pipelines.

* Multiple pipelines
* Deal stages
* Opportunity management
* Deal values
* Probability tracking
* Expected close dates
* Sales representatives
* Pipeline forecasting
* Deal activity history
* Drag-and-drop pipeline management

---

### Contact & Company Management

Maintain structured business relationships.

* Individual contacts
* Organizations
* Multiple contacts per company
* Contact roles
* Company relationships
* Communication history
* Associated deals
* Associated activities

---

### Task & Activity Management

Help teams organize their daily work.

* Tasks
* Meetings
* Calls
* Follow-ups
* Reminders
* Activity timelines
* Task assignment
* Due dates
* Priorities
* Activity status

---

### Team Management

Organizations can create and manage their internal teams.

* Team members
* Departments
* Teams
* User invitations
* User status
* Team assignments
* Ownership management
* Activity tracking

---

### Role-Based Access Control

Access to CRM resources is controlled through roles and permissions.

Example roles:

* Super Admin
* Organization Admin
* Manager
* Sales Manager
* Sales Representative
* Support Agent
* Marketing Manager
* Viewer

The permission system is designed to support granular access control as the platform grows.

---

### Multi-Tenant Architecture

Nexora CRM is designed as a multi-tenant SaaS application.

Each organization operates within its own workspace.

```text
Platform
│
├── Organization A
│   ├── Users
│   ├── Customers
│   ├── Leads
│   ├── Deals
│   └── Reports
│
├── Organization B
│   ├── Users
│   ├── Customers
│   ├── Leads
│   ├── Deals
│   └── Reports
│
└── Organization C
    ├── Users
    ├── Customers
    ├── Leads
    ├── Deals
    └── Reports
```

Tenant isolation is a core architectural requirement of the platform.

---

## Dashboard & Analytics

The CRM dashboard provides an overview of business performance.

Planned analytics include:

* Total customers
* New leads
* Converted leads
* Open opportunities
* Closed deals
* Revenue
* Pipeline value
* Conversion rate
* Sales performance
* Team performance
* Activity statistics
* Monthly trends

---

## Notifications

The platform is designed to support real-time and scheduled notifications.

Examples:

* New lead assigned
* Task due
* Meeting reminder
* Deal updated
* Customer activity
* Team invitation
* System notifications

---

## Search & Filtering

A global search system is planned to allow users to quickly find CRM data.

Searchable resources can include:

* Customers
* Contacts
* Companies
* Leads
* Deals
* Tasks
* Users

Advanced filtering can be used for:

* Status
* Owner
* Date
* Region
* Industry
* Pipeline
* Deal value
* Lead source

---

## Internationalization

Since Nexora CRM is designed for multinational organizations, the platform is structured with internationalization in mind.

Planned support includes:

* Multiple languages
* Multiple currencies
* Time zones
* Regional date formats
* Number formatting
* Localized notifications
* Organization-specific settings

---

## Security

Security is treated as a core part of the architecture.

The platform is designed around:

* Authentication
* Authorization
* Role-based access control
* Tenant isolation
* Secure API routes
* Input validation
* Server-side authorization
* Secure environment variables
* Database constraints
* Protected resources
* Audit logging

Sensitive configuration values should never be committed to the repository.

---

# Technology Stack

## Frontend

* Next.js
* React
* TypeScript
* Tailwind CSS
* shadcn/ui
* Lucide Icons

## Backend

* Next.js App Router
* Server Components
* Server Actions
* Route Handlers
* REST-style APIs where required

## Database

* PostgreSQL
* Prisma ORM

## Authentication

Authentication can be implemented using a dedicated authentication provider such as:

* Clerk
* Auth.js

The authentication layer is responsible for user identity, sessions, and organization membership.

## Validation

* Zod

## Forms

* React Hook Form
* Zod validation

## Data Management

Depending on the application requirements:

* Server Components
* Server Actions
* TanStack Query

## Charts & Analytics

* Recharts

## UI

* Tailwind CSS
* shadcn/ui
* Radix UI

## File Storage

Planned support:

* AWS S3
* Cloudflare R2
* UploadThing

## Email

Planned support:

* Resend

## Background Jobs

For asynchronous tasks:

* Inngest
* Trigger.dev

## Deployment

Recommended deployment stack:

* Vercel
* PostgreSQL provider
* Object storage provider
* Managed authentication provider

---

# Architecture

The application follows a modular architecture designed to keep business logic maintainable as the platform grows.

```text
Nexora CRM
│
├── Authentication
│
├── Organizations
│
├── Users & Teams
│
├── Customers
│
├── Contacts
│
├── Leads
│
├── Opportunities
│
├── Sales Pipelines
│
├── Tasks & Activities
│
├── Notifications
│
├── Reports & Analytics
│
├── Billing
│
├── Settings
│
└── Audit Logs
```

---

# Project Structure

```text
nexora-crm/
│
├── app/
│   ├── (auth)/
│   │   ├── login/
│   │   ├── register/
│   │   └── forgot-password/
│   │
│   ├── (dashboard)/
│   │   ├── dashboard/
│   │   ├── customers/
│   │   ├── contacts/
│   │   ├── leads/
│   │   ├── deals/
│   │   ├── pipelines/
│   │   ├── tasks/
│   │   ├── activities/
│   │   ├── reports/
│   │   └── settings/
│   │
│   ├── api/
│   │   ├── customers/
│   │   ├── contacts/
│   │   ├── leads/
│   │   ├── deals/
│   │   ├── users/
│   │   └── organizations/
│   │
│   ├── layout.tsx
│   ├── page.tsx
│   └── globals.css
│
├── components/
│   ├── ui/
│   ├── dashboard/
│   ├── customers/
│   ├── leads/
│   ├── deals/
│   ├── contacts/
│   ├── tasks/
│   └── shared/
│
├── lib/
│   ├── auth/
│   ├── db/
│   ├── validations/
│   ├── permissions/
│   ├── services/
│   ├── utils/
│   └── constants/
│
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
│
├── hooks/
│
├── types/
│
├── actions/
│
├── public/
│
├── tests/
│   ├── unit/
│   ├── integration/
│   └── e2e/
│
├── .env.example
├── .gitignore
├── eslint.config.js
├── next.config.ts
├── package.json
├── tsconfig.json
└── README.md
```

---

# Core Data Model

The initial database architecture is centered around organizations and their business data.

```text
Organization
│
├── Users
│
├── Teams
│
├── Customers
│   └── Contacts
│
├── Leads
│
├── Pipelines
│   └── Pipeline Stages
│
├── Deals
│
├── Tasks
│
├── Activities
│
├── Notifications
│
└── Audit Logs
```

Every organization-owned resource should maintain an organization/tenant relationship to enforce data isolation.

---

# Environment Variables

Create a `.env.local` file:

```env
DATABASE_URL=

NEXT_PUBLIC_APP_URL=

AUTH_SECRET=

AUTH_PROVIDER_SECRET=

NEXT_PUBLIC_AUTH_PUBLISHABLE_KEY=

STORAGE_ACCESS_KEY=

STORAGE_SECRET_KEY=

STORAGE_BUCKET=

EMAIL_API_KEY=
```

Never commit `.env.local` or production secrets to Git.

---

# Getting Started

## 1. Clone the repository

```bash
git clone https://github.com/ArunRathor09/nexora-crm.git
```

## 2. Navigate to the project

```bash
cd nexora-crm
```

## 3. Install dependencies

```bash
npm install
```

## 4. Configure environment variables

```bash
cp .env.example .env.local
```

Add the required environment variables.

## 5. Setup Prisma

```bash
npx prisma generate
```

Run database migrations:

```bash
npx prisma migrate dev
```

## 6. Start development server

```bash
npm run dev
```

The application will be available at:

```text
http://localhost:3000
```

---

# Development Workflow

The project follows a feature-oriented development workflow.

### Feature Development

```text
Requirement
     ↓
Database Model
     ↓
Validation
     ↓
Server Logic
     ↓
API / Server Action
     ↓
UI
     ↓
Testing
     ↓
Code Review
     ↓
Deployment
```

---

# Git Workflow

Recommended branch structure:

```text
main
│
├── develop
│
├── feature/customer-management
├── feature/lead-management
├── feature/sales-pipeline
├── feature/team-management
└── fix/authentication
```

Commit examples:

```bash
git commit -m "feat: add customer management"
git commit -m "feat: add lead pipeline"
git commit -m "fix: resolve organization authorization issue"
git commit -m "refactor: improve customer service layer"
```

---

# Testing Strategy

The project is designed to support multiple levels of testing.

### Unit Tests

Test individual functions and business logic.

### Integration Tests

Test database operations, API routes, and service interactions.

### End-to-End Tests

Test complete user workflows such as:

```text
Login
  ↓
Create Organization
  ↓
Invite Team Member
  ↓
Create Customer
  ↓
Create Lead
  ↓
Convert Lead
  ↓
Create Deal
  ↓
Move Deal Through Pipeline
  ↓
Close Deal
```

---

# Scalability Considerations

Nexora CRM is designed with long-term scalability in mind.

Important architectural considerations include:

* Multi-tenant architecture
* Database indexing
* Efficient queries
* Pagination
* Server-side authorization
* Background jobs
* Caching
* Rate limiting
* File storage separation
* Audit logging
* Observability
* Horizontal scaling

Large datasets should be handled through pagination and optimized database queries rather than loading complete datasets into the client.

---

# Performance

Performance goals include:

* Fast initial page loads
* Server-side data fetching
* Minimal client-side JavaScript
* Optimized database queries
* Lazy loading where appropriate
* Efficient caching
* Optimized images
* Code splitting
* Responsive UI

Next.js Server Components are used wherever client-side interactivity is not required.

---

# SaaS Architecture

Nexora CRM is planned around a subscription-based SaaS model.

Potential subscription structure:

```text
Free
│
├── Limited users
├── Limited customers
└── Basic CRM

Professional
│
├── More users
├── Advanced pipelines
├── Analytics
└── Automation

Business
│
├── Advanced permissions
├── Advanced analytics
├── Automation
├── Integrations
└── Priority support

Enterprise
│
├── Custom limits
├── SSO
├── Advanced security
├── Dedicated support
├── Custom integrations
└── Enterprise controls
```

Billing can later be integrated with a payment provider such as Stripe.

---

# Future Integrations

The platform can be extended with third-party integrations.

Potential integrations include:

* Google Workspace
* Microsoft 365
* Slack
* Microsoft Teams
* Zoom
* WhatsApp Business
* Stripe
* Mailchimp
* HubSpot
* Salesforce
* Zapier
* Webhooks
* REST APIs

---

# Automation

The CRM ships with a working automation engine that runs in three layers:

1. **Save-time events** — `lib/crm/automation-events.ts` runs immediately after a lead, follow-up, payment, document, application, or activity is saved.
2. **Dashboard auto-run** — the automation center scores leads and applies any remaining batched rules once per local day (or manually on demand).
3. **Scheduled database job** — `supabase/automation.sql` installs a `pg_cron` job that keeps working when nobody has the CRM open.

Implemented rules include:

* Lead scoring with upward-only priority escalation
* Round-robin counsellor assignment to the least-loaded existing counsellor
* First-contact and hot-lead callback tasks
* Four-step automated drip sequence (call → WhatsApp → email → final call)
* Pipeline progression from activities, applications, and tuition payments
* Missing-document checklist when an application is created
* Automatic student 360° profile when a lead reaches Admitted
* Automatic `VV-YYYY-NNNN` receipt numbers when a fee is paid
* Fee reminders and automatic overdue marking
* Overdue follow-up escalation
* Stale-lead re-engagement after a week of silence
* Next-follow-up-date synchronisation
* Daily in-app digest of due tasks, overdue work, fees, documents, and stalled applications

External email/WhatsApp delivery and AI calling still require provider integrations.

---

# Audit Logs

Important organization activities can be recorded for accountability and security.

Example:

```text
User: John Doe
Action: Updated Lead
Resource: Lead #1024
Field: Status
From: New
To: Qualified
Timestamp: 2026-10-05
```

Audit logging becomes especially important for enterprise organizations.

---

# Observability

Production monitoring should cover:

* Application errors
* API failures
* Database performance
* Authentication failures
* Background job failures
* Slow requests
* User-facing errors

Potential tools:

* Sentry
* Vercel Analytics
* OpenTelemetry
* Structured application logging

---

# Security Roadmap

Security improvements planned for the platform include:

* RBAC
* Tenant isolation
* Rate limiting
* CSRF protection where applicable
* Input validation
* Secure headers
* API authorization
* Audit logs
* Session security
* Secure file uploads
* Data encryption
* Backup strategy
* Enterprise SSO
* Two-factor authentication

---

# Roadmap

## Phase 1 — Foundation

* [ ] Project setup
* [ ] Next.js configuration
* [ ] TypeScript configuration
* [ ] Tailwind setup
* [ ] Database setup
* [ ] Prisma configuration
* [ ] Authentication
* [ ] Basic application layout

## Phase 2 — Organization

* [ ] Organization creation
* [ ] Organization settings
* [ ] User management
* [ ] Team management
* [ ] Invitations
* [ ] Roles and permissions

## Phase 3 — CRM Core

* [ ] Customer management
* [ ] Contact management
* [ ] Company management
* [ ] Lead management
* [ ] Deal management
* [ ] Sales pipelines

## Phase 4 — Productivity

* [ ] Tasks
* [ ] Activities
* [ ] Meetings
* [ ] Reminders
* [ ] Notifications
* [ ] Global search

## Phase 5 — Analytics

* [ ] Dashboard
* [ ] Sales reports
* [ ] Revenue analytics
* [ ] Team performance
* [ ] Pipeline analytics
* [ ] Custom reports

## Phase 6 — Automation

* [x] Workflow engine
* [x] Trigger system
* [x] Automated tasks
* [ ] Email automation
* [ ] Notifications
* [x] Scheduled jobs

## Phase 7 — SaaS

* [ ] Subscription plans
* [ ] Billing
* [ ] Usage limits
* [ ] Organization billing
* [ ] Subscription management

## Phase 8 — Enterprise

* [ ] SSO
* [ ] Advanced RBAC
* [ ] Audit logs
* [ ] Advanced security
* [ ] Data export
* [ ] Enterprise integrations
* [ ] Multi-region considerations

---

# API Design

The application can expose resource-oriented APIs.

Example:

```text
/api/organizations
/api/users
/api/teams
/api/customers
/api/contacts
/api/leads
/api/deals
/api/pipelines
/api/tasks
/api/activities
/api/notifications
/api/reports
```

Example customer operations:

```text
GET     /api/customers
POST    /api/customers
GET     /api/customers/:id
PATCH   /api/customers/:id
DELETE  /api/customers/:id
```

Authorization must be checked before accessing organization-owned resources.

---

# Coding Principles

The project follows these principles:

* Type safety first
* Reusable components
* Separation of concerns
* Server-first architecture
* Secure authorization
* Validated inputs
* Small and maintainable modules
* Consistent naming
* Meaningful commits
* Minimal duplication
* Performance-conscious queries
* Production-oriented architecture

---

# Project Status

**Status:** In Development

Nexora CRM is currently being developed as a scalable SaaS CRM platform. Features and architecture may evolve as the project progresses.

---

# Contributing

Contributions, suggestions, and improvements are welcome.

Before submitting a pull request:

1. Create a feature branch.
2. Implement the change.
3. Add or update tests where required.
4. Verify TypeScript and linting.
5. Write a meaningful commit message.
6. Open a pull request with a clear description.

---

# License

This project is currently intended for private development.

License terms will be added before public distribution.

---

## Author

**Arun Rathore**

Frontend Developer | Full-Stack Developer

GitHub: `ArunRathor09`

---

## Nexora CRM

A modern CRM platform built for scalable business operations.

**Customers. Leads. Sales. Teams. Workflows. Analytics. One platform.**
