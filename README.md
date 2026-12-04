# RESCUE Alert local demo

This React + TypeScript frontend connects to a local Express API backed by SQLite. Sign-in is required; accounts are provisioned by an administrator rather than through public registration. Cases, trusted-contact snapshots, responder profiles, chat messages, audit events, accounts, and sessions persist on the machine running the demo.

The member dashboard supports a 3-tap RESCUE Alert trigger (default, within 3 seconds) or an optional 5-tap trigger (within 5 seconds), haptic feedback when the browser supports it, and a 3-second cancellation window. Phone power-button presses cannot be detected by this browser app. Alert cases appear in the local RESCUE Control Room and can be acknowledged and discussed using the local app.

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

## Provision an account

In PowerShell, create an account using a hidden password prompt. Run this from the project folder:

```powershell
$email = Read-Host "Account email"
$securePassword = Read-Host "Account password (12+ characters)" -AsSecureString
$password = [System.Net.NetworkCredential]::new("", $securePassword).Password
[ordered]@{ email = $email; password = $password } | ConvertTo-Json -Compress | node .\server\create-user.mjs
Remove-Variable email, securePassword, password
```

Sign in at the Vite URL with that email and password. Passwords are stored as salted scrypt hashes; browser sessions use HttpOnly, SameSite cookies and expire after 12 hours. There is no public registration or password-reset flow.

## Configure Google sign-in

Create a Google OAuth 2.0 Web application client. Add this authorized redirect URI in Google Cloud Console:

```text
http://127.0.0.1:5173/api/auth/google/callback
```

Set the client credentials in the same PowerShell window used to start the API, then restart `npm run dev:api`:

```powershell
$env:GOOGLE_CLIENT_ID = "<your-client-id>"
$env:GOOGLE_CLIENT_SECRET = "<your-client-secret>"
npm run dev:api
```

The redirect URI defaults to the local URL above; override it with `GOOGLE_REDIRECT_URI` if needed. Set `RESCUE_FRONTEND_URL` if the frontend is served from a different URL. Never commit OAuth credentials. Google sign-in only accepts an email that an administrator has already provisioned with the account command above; it does not create accounts automatically. The flow uses OAuth state, PKCE, nonce, and signature-verified Google ID tokens.

Run the API tests with `npm run test:api` and build/type-check the frontend with `npm run build`.

## Local API

- `GET /api/health`, `/api/auth/session`, `/api/auth/providers`, `/api/cases`, `/api/responders`, `/api/audit`
- `POST /api/auth/login`, `/api/auth/logout`
- `GET /api/auth/google`, `/api/auth/google/callback` (when configured)
- `POST /api/cases`, `/api/cases/:id/acknowledge`, `/api/cases/:id/assign`
- Local Control Team responder verification and assignment; police/emergency-service operations are unavailable without an official integration
- Responder status, messages, case close, and audit-event persistence

The API binds to loopback, restricts browser origins to the local Vite origin, applies security headers, limits request size/rate, and validates request fields.

## Safety and production boundary

This is **not production-ready**. Although the local demo requires an account to sign in, all signed-in users share the same demo data; there is no per-user data isolation, role-based access control, account recovery, encrypted database storage, or production-grade operational control. Responder verification and the local audit log are simulations, not secure approvals or tamper-resistant records. Do not expose this service to a network or use real personal, location, medical, responder, or emergency data. The local SQLite database is not encrypted and is intended only for fake demo data.

Push, SMS, WhatsApp, and in-app audio calls are not integrated; selecting notification channels only saves preferences and does not send anything. With explicit location consent and browser permission, the member's browser can share location updates with this local API while a case is active; this is not an external monitoring service. Battery reporting depends on browser support. Audio recording and photo/video capture are not implemented, even when their consent preferences are selected. Police and emergency-service verification, assignment, and status confirmation are blocked unless an official integration is configured; the RESCUE Alert status must not be interpreted as a police notification. No emergency services or trusted contacts are contacted by this demo. A production system requires security and privacy review, authenticated/authorized identities, encrypted storage and transport, consent and retention policies, operational monitoring, verified local-service data, and approved official integrations before it can be used in real incidents.
