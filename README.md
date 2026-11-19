# RESCUE Alert local demo

This React + TypeScript frontend connects to a local Express API backed by SQLite. Cases, responder profiles, chat messages, and audit events persist on the machine running the demo.

## Requirements

- Node.js 22.5 or newer (`node:sqlite` is used by the local API)
- npm

## Run locally

Open two terminals in this folder:

```powershell
npm run dev:api
```

```powershell
npm run dev
```

Open the Vite URL shown in the second terminal. The Vite server proxies `/api` requests to `http://127.0.0.1:3001`. The SQLite file is created at `server/data/rescue-demo.sqlite`.

Run the API tests with `npm run test:api` and build/type-check the frontend with `npm run build`.

## Local API

- `GET /api/health`, `/api/cases`, `/api/responders`, `/api/audit`
- `POST /api/cases`, `/api/cases/:id/acknowledge`, `/api/cases/:id/assign`
- Responder verification and police-assignment/status confirmation demo workflows
- Responder status, messages, case close, and audit-event persistence

The API binds to loopback, restricts browser origins to the local Vite origin, applies security headers, limits request size/rate, and validates request fields.

## Safety and production boundary

This is **not production-ready** and has no authentication or role-based access control. The local admin/profile-verification controls are simulations, not secure approvals. Do not expose this service to a network or use real personal, location, medical, responder, or emergency data. The local SQLite database is not encrypted and is intended only for fake demo data.

No push, SMS, WhatsApp, phone, live location, battery, recording, evidence capture, or official police/emergency-service integration is implemented. No emergency services are contacted. A production system requires security and privacy review, authenticated/authorized identities, encrypted storage and transport, consent and retention policies, operational monitoring, and approved official integrations before it can be used in real incidents.
