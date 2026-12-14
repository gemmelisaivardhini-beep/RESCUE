# RESCUE Alert local demo

This React + TypeScript frontend connects to a local Express API backed by SQLite. Members can register and sign in; operator accounts must be provisioned locally by an administrator. Cases, trusted-contact snapshots, Safe-Walk check-ins, responder profiles, chat messages, audit events, accounts, and sessions persist on the machine running the demo.

The member dashboard supports a 3-tap RESCUE Alert trigger (default, within 3 seconds) or an optional 5-tap trigger (within 5 seconds), haptic feedback when the browser supports it, and a 3-second cancellation window. Phone power-button presses cannot be detected by this browser app. Alert cases appear in the local RESCUE Control Room and can be acknowledged and discussed using the local app.

Open sessions receive live case and message updates, with periodic refresh after a connection interruption. Safe-Walk expiry is checked by the running API even when the member's browser is closed; overdue timers are processed when the API starts again. History, including past cases, transcripts, timelines, and check-ins, is accessible only to Control Room operators. Members can view and manage their active cases and check-ins.

The Safe Journey screen offers a manual call button for the user-provided Control Room number `1234567890`, followed by a six-digit journey passcode and ten-minute check-ins. The call button opens the device's phone app; neither the phone number nor the call outcome is verified by RESCUE. When a check-in is more than two minutes late, the running server creates a local alert for operator review. The expected arrival timer can also create an alert. The server processes overdue checks when restarted; it cannot monitor anything while stopped. The passcode is salted and hashed, never returned in API responses, and in-app verification is rate-limited. Optional Twilio calls can be configured as described below; they are disabled by default. Push reminders and external follow-up are not configured. The English/Telugu language selector covers core navigation, journey instructions, and selected alert screens; some other screens and server errors remain in English.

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

To generate the browser HTML, CSS, and JavaScript, run `npm run build`. The files are written to `dist/`; run `npm start` and open `http://127.0.0.1:3001` to serve them with the API. They cannot provide accounts, history, or live updates on their own without the server.

## Provision an operator account

In PowerShell, create an account using a hidden password prompt. Run this from the project folder:

```powershell
$email = Read-Host "Account email"
$securePassword = Read-Host "Account password (12+ characters)" -AsSecureString
$password = [System.Net.NetworkCredential]::new("", $securePassword).Password
[ordered]@{ email = $email; password = $password } | ConvertTo-Json -Compress | node .\server\create-user.mjs
Remove-Variable email, securePassword, password
```

The account command defaults to the operator role; add `--role member` after the script path to provision a member instead. Members can also register from the sign-in page. Passwords are stored as salted scrypt hashes; browser sessions use HttpOnly, SameSite cookies and expire after 12 hours. There is no password-reset flow.

Use `http://127.0.0.1:3001/` for member registration and sign-in. Open `http://127.0.0.1:3001/control-room` and sign in with an operator account to access the Control Room. Each sign-in accepts only its own role. If another account is already signed in on that browser, use the displayed sign-out button to switch accounts.

## Assign a support member to a case

Sign in to the Control Room as an operator, open **Responders**, and add the person's name, phone and contact email, such as a Gmail address. A 10-digit Indian mobile number is saved with the `+91` country code; other numbers must include `+` and the country code. Linking an existing operator account is optional. An operator can approve the profile locally. This is a manual local approval, not an official identity verification.

In **Cases**, acknowledge the alert and select the approved support member. A contact-only person can be called manually but cannot sign in or accept an assignment in the app. To enable those features, provision an operator account using the instructions above and link it to the person's profile. The assigned person can then sign in and choose **Accept My Assignment**. Reassignment clears the prior acceptance. All operator accounts can view and coordinate all cases, including cases assigned to someone else. Assignment does not automatically call, email, text, or otherwise notify anyone; a logged-in operator must monitor the queue. Earlier preloaded example responders are hidden and cannot be assigned, but existing database records are not deleted.

## Configure Google sign-in

In your Google OAuth 2.0 Web client, add this authorized redirect URI in Google Cloud Console:

```text
http://127.0.0.1:3001/api/auth/google/callback
```

From the project folder, run this local setup script. It prompts for the client ID and a hidden client secret and writes them to the Git-ignored `.env.google` file. Do not post the secret in chat or commit the file.

```powershell
& .\scripts\configure-google.ps1
npm start
```

Restart the server after setup and open `http://127.0.0.1:3001`. The user sign-in offers Google and creates a member account the first time a new Google identity signs in. An existing password user must sign in normally and choose **Link Google account** in Settings; accounts are never linked just because their emails match. Control Room operators use their separate password sign-in. The flow uses OAuth state, PKCE, nonce, signed ID tokens, and Google's stable subject identifier. For the Vite development server, register `http://127.0.0.1:5173/api/auth/google/callback` as an additional redirect and set `GOOGLE_REDIRECT_URI` and `RESCUE_FRONTEND_URL` to the Vite URLs before starting the API.

Run the API tests with `npm run test:api` and build/type-check the frontend with `npm run build`.

## Optional Twilio journey calls

The adapter uses the official Twilio SDK and is disabled unless all of these environment variables are set when starting the API:

- `RESCUE_VOICE_ENABLED=true`
- `TWILIO_ACCOUNT_SID`: the Twilio account SID.
- `TWILIO_AUTH_TOKEN`: the account's Auth Token, used for API authentication and webhook signature validation. Keep it secret and out of the repository and chat.
- `TWILIO_FROM_NUMBER`: a Twilio number or verified caller ID in E.164 form, such as `+15551234567`.
- `RESCUE_VOICE_PUBLIC_ORIGIN`: the public HTTPS origin with a trusted certificate, for example `https://voice.example.com`. It must not contain a path, port, query, or credentials.

Twilio must be able to reach only the signed POST callbacks under `/api/voice/twiml/`, `/api/voice/result/`, and `/api/voice/status/`. Use a restricted HTTPS reverse proxy that forwards only those paths to the local API; **do not expose the whole demo or its unencrypted SQLite database to the Internet**. This project does not create or configure that proxy. Merely entering environment variables does not verify that the number, account, proxy, or callbacks work. Use test data and verify the complete flow before relying on it; provider and carrier charges may apply.

When configured, the journey form offers an explicit opt-in and asks for the recipient's number in E.164 format. At each due check, the running server makes at most one call for that check, asks for the six-digit journey passcode using the phone keypad, and validates signed Twilio webhooks. Twilio processes the dialed number and entered keypad digits, so use a journey passcode distinct from all other credentials. Call status is visible to the member and operator; an answered or completed call alone is not a successful check-in. A correct code advances the next check; an unanswered, failed, incorrect, or late check stays unconfirmed and creates a local case after the grace period. No emergency service or human operator is automatically called, and there is no automatic retry after a call-placement error. Calls depend on the local server, internet connection, provider and callback availability. The spoken prompt uses the language selected when the journey starts.

## Local API

- `GET /api/health`, `/api/auth/session`, `/api/auth/providers`, `/api/cases`, `/api/responders`, `/api/audit`, `/api/events`, `/api/voice`
- `POST /api/auth/register`, `/api/auth/login`, `/api/auth/logout`
- `GET /api/auth/google`, `/api/auth/google/callback` (when configured)
- `POST /api/cases`, `/api/cases/:id/acknowledge`, `/api/cases/:id/assign`, `/api/cases/:id/accept-assignment`
- Locally approved Control Team profiles and assignments; police/emergency-service operations are unavailable without an official integration
- Responder status, messages, case close, and audit-event persistence

The API binds to loopback, restricts browser origins to the local Vite origin, applies security headers, limits request size/rate, and validates request fields.

## Safety and production boundary

This is **not production-ready**. Members can access their own cases and contacts, while operator accounts can access cases across members. There is no account recovery, encrypted database storage, or production-grade operational control. Responder verification and the local audit log are simulations, not secure approvals or tamper-resistant records. Do not expose this service to a network or use real personal, location, medical, responder, or emergency data. The local SQLite database is not encrypted and is intended only for fake demo data.

Push, SMS, WhatsApp, and in-app audio calls are not integrated. The optional outbound Twilio check-in service does not contact emergency services or trusted contacts. With explicit location consent and browser permission, the member's browser can share location updates with this local API while a case is active; this is not an external monitoring service. Battery reporting depends on browser support. Audio recording and photo/video capture are not implemented. Police and emergency-service verification, assignment, and status confirmation are blocked unless an official integration is configured; the RESCUE Alert status must not be interpreted as a police notification. A production system requires security and privacy review, authenticated/authorized identities, encrypted storage and transport, consent and retention policies, operational monitoring, verified local-service data, and approved official integrations before it can be used in real incidents.
