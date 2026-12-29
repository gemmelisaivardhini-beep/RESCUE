# RESCUE Alert

This React + TypeScript app connects to an Express API backed by SQLite and can run locally or as a single-instance Render demo. Members can register and sign in; operator accounts must be provisioned by an administrator. Cases, trusted-contact snapshots, Safe-Walk check-ins, responder profiles, chat messages, audit events, accounts, and sessions persist on the server instance.

The member dashboard supports a 3-tap RESCUE Alert trigger (default, within 3 seconds) or an optional 5-tap trigger (within 5 seconds), haptic feedback when the browser supports it, and a 3-second cancellation window. Phone power-button presses cannot be detected by this browser app. Alert cases appear in the local RESCUE Control Room and can be acknowledged and discussed using the local app.

Open sessions receive live case and message updates, with periodic refresh after a connection interruption. Safe-Walk expiry is checked by the running API even when the member's browser is closed; overdue timers are processed when the API starts again. History, including past cases, transcripts, timelines, and check-ins, is accessible only to Control Room operators. Members can view and manage their active cases and check-ins.

The Safe Journey screen offers a manual call button for the user-provided Control Room number `1234567890`, followed by a six-digit journey passcode and ten-minute check-ins. The call button opens the device's phone app; neither the phone number nor the call outcome is verified by RESCUE. When a check-in is more than two minutes late, the running server creates a local alert for operator review. The expected arrival timer can also create an alert. The server processes overdue checks when restarted; it cannot monitor anything while stopped. The passcode is salted and hashed, never returned in API responses, and in-app verification is rate-limited. Optional Twilio calls can be configured as described below; they are disabled by default. Push reminders and external follow-up are not configured. The English/Telugu language selector covers core navigation, journey instructions, and selected alert screens; some other screens and server errors remain in English.

## Requirements

- Node.js 22.5 or newer (`node:sqlite` is used by the local API)
- npm

## Run locally

For local development, open two terminals in this folder:

```powershell
npm run dev:api
```

```powershell
npm run dev
```

Open the Vite URL shown in the second terminal. The Vite server runs at `http://127.0.0.1:5174` and proxies `/api` requests to `http://127.0.0.1:3001`. The SQLite file is created at `server/data/rescue-demo.sqlite`.

Firebase Google sign-in is optional locally. Copy `.env.example` to `.env` and fill in the Firebase values described in [Firebase Google sign-in](#firebase-google-sign-in). The API loads `.env`, and Vite loads the `VITE_` values when it starts.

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

Use `http://127.0.0.1:3001/` for member registration and sign-in. Open `http://127.0.0.1:3001/control-room` for operator email and password login. Each portal checks the account role and uses a separate session cookie. You can use both in the same browser. Sign out of each portal separately on a shared device.

### Restore the Paderu operator after an ephemeral restart

The API can restore the existing `controlroom@paderu` operator at startup from the private server variable `RESCUE_PADERU_OPERATOR_VERIFIER`. The value is `scrypt-v1:<password_salt>:<password_hash>` using the two base64url fields from the authorized source operator's SQLite record. Treat this value as a secret. Keep it in Render's service environment, out of Git, browser configuration, build output and logs. Never use a `VITE_` prefix for it.

An unset variable leaves provisioning manual. An existing matching account keeps its ID and profile. An invalid value or a conflicting account stops startup without modifying that account. For the free demo service, replacing the verifier and redeploying with fresh storage rotates the password. Removing the setting prevents restoration on a fresh database. On persistent storage, disabling restoration does not delete a previously created account.

Only this operator's login survives via this setting. Sessions, cases and other SQLite records still need persistent storage to survive a restart.

## Offline help

On each device and site, open **Offline help** or **Offline operator guide** online and wait for **Both guides saved for offline use**. The production app also prepares both guides on first load. Use HTTPS or localhost with service workers and storage enabled. Clearing browser data removes the saved guides.

When a navigation fails, `/` opens the Indian helpline reference and `/control-room` opens public operator procedures. Bookmark `/offline.html` and `/operator-guide.html` for direct access in English or Telugu. Calls open the device dialer and require phone service. Offline mode cannot sign in, display private cases, send alerts or messages, or complete check-ins. Nothing is queued for later. Check the latest status after reconnecting.

The service worker stores only those two static pages, their CSS and their language/status script. Increment the cache version in `public/sw.js` when changing guide files. To test locally, build and run the production server, wait for the saved indicator, then stop the server and revisit each portal in the same browser.

## Select an operating station

Choose the operating police station at `/control-room` and sign in with the existing Paderu account. Change the station from the Control Room header. The API saves the choice in the operator session and labels subsequent audit events with the operator name and station. The district queue stays shared. Selection neither creates a login nor contacts a police service.

The 14 demo choices in `src/asr-stations.json` cover the [current ASR district mandals](https://allurisitharamaraju.ap.gov.in/history/) using the [former Visakhapatnam police directory](https://vizagdistrictpolice.in/mayihelpyou.php). The [ASR station page](https://allurisitharamaraju.ap.gov.in/police-stations/) lists only Paderu. Confirm local changes before treating the list as complete. The same names drive the English and Telugu selectors and the API allowlist.

## Assign a support member to a case

Under **Control Room → Cases**, **Case shortcuts** opens the first two and last two entries in the current alert queue. Each case appears once when the queue has fewer than four entries. **Open cases only** limits the shortcuts to actionable alerts and leaves the full queue visible. Opening a case marks it read for the current operator. **Back to queue** returns to the shortcut or list entry you used. Resolved records are read-only.

In **Responders**, select a station, enter the person's name and phone, and optionally add a contact email. A 10-digit Indian mobile number is saved with the `+91` country code. Other numbers must include `+` and the country code. New profiles are linked to the signed-in operator, who can manage profiles across multiple stations. Approve each profile locally before assignment. Changing a station or operator requires reassignment of any open cases and a fresh local approval.

In **Cases**, acknowledge the alert and choose an approved support member by station. The responsible operator can choose **Accept Assignment**. Reassignment clears the prior acceptance. Contact the responder separately to confirm availability. The app does not call or message anyone automatically. Older unlinked profiles need an operator and station before they can be assigned again. Earlier example responders remain hidden.

## Firebase Google sign-in

The member sign-in uses Firebase Authentication's Google provider. The server verifies Firebase ID tokens and then issues RESCUE's own HttpOnly session cookie. Operator accounts continue to use their provisioned email/password login. Existing password members can link Google from Settings after signing in; the verified Google email must match the RESCUE account email.

1. In the Firebase Console, select your project, add a Web app, and enable **Authentication → Sign-in method → Google**.
2. Add each sign-in hostname under **Authentication → Settings → Authorized domains**. For this deployment use `rescue-g9gk.onrender.com` and `rescue-liart.vercel.app`. Add a development host only if you use it.
3. On the API server, set `FIREBASE_PROJECT_ID` to the trusted project ID. Copy the matching Firebase Web app's `apiKey`, `authDomain`, `projectId`, and `appId` to the four `VITE_FIREBASE_*` variables in `.env.example`. Use Render environment variables for deployment and the ignored `.env` file locally.
4. Set `RESCUE_FRONTEND_URL` on Render to the exact Vercel origin, currently `https://rescue-liart.vercel.app`. The rewrite in `vercel.json` forwards `/api/*` to the Render service. Update the rewrite destination if the Render hostname changes. Each site keeps its own session cookie.

Both sites read the public Web configuration from `/api/auth/providers`. Check for `firebaseEnabled: true` on each site after deployment. The separate `googleEnabled` flag describes the older direct OAuth routes. Firebase Admin verifies ID token signatures using Google's public keys and checks the issuer and audience against the server project ID. This verification step needs no service-account private key. Keep any administrative credentials out of the web configuration.

## Host the demo on Render

The checked-in `render.yaml` prepares a single Node web service in Singapore. Render builds the frontend, serves it from Express, and mounts a persistent disk for SQLite. Deploy it from Render's **Blueprint** flow and provide the Firebase environment values when prompted. A paid web-service plan is required for the persistent disk. A manually created free service loses local SQLite data on restart or redeployment. Use demo accounts only.

The SQLite disk is intended for a single service instance and does not provide database encryption, managed backups, or horizontal scaling. Do not scale this service to multiple instances. This deployment does **not** make RESCUE suitable for real emergency response or sensitive personal data. A real production system needs a reviewed security/privacy design, a managed database with backups and encryption, reliable operational monitoring, verified emergency-service integrations, and tested incident procedures before collecting real data.

To deploy updates, push the code to the connected repository. Render runs `npm ci --include=dev && npm run build` so TypeScript can use the React type declarations even with `NODE_ENV=production`. Render then runs `npm start`. The server listens on the public network interface using the port Render assigns. Check `/api/health` after deploy.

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
