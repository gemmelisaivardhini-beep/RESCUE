import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

function firebaseProjectId(env) {
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  const clientId = env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (!projectId || (clientId && clientId !== projectId)) return undefined;
  return projectId;
}

// This allowlist is returned to browsers on both deployment hosts.
export function readFirebaseWebConfig(env = process.env) {
  const projectId = firebaseProjectId(env);
  const apiKey = env.VITE_FIREBASE_API_KEY?.trim();
  const appId = env.VITE_FIREBASE_APP_ID?.trim();
  const authDomain = env.VITE_FIREBASE_AUTH_DOMAIN?.trim();
  if (!projectId || !apiKey || !appId || !authDomain || !/^[a-z0-9.-]+$/i.test(authDomain)) {
    return undefined;
  }
  return { projectId, apiKey, appId, authDomain };
}

export async function verifyFirebaseGoogleToken(idToken, env = process.env) {
  const projectId = firebaseProjectId(env);
  if (!projectId) throw new Error("Firebase project is not configured.");

  // Standard ID token verification uses Google's public signing keys. Pin the
  // audience and issuer to the project selected by the server operator.
  const appName = `rescue-firebase-auth-${projectId}`;
  const app = getApps().find((item) => item.name === appName) ?? initializeApp({ projectId }, appName);
  const decoded = await getAuth(app).verifyIdToken(idToken);
  return {
    uid: decoded.uid,
    email: decoded.email,
    name: decoded.name,
    emailVerified: decoded.email_verified === true,
    provider: decoded.firebase?.sign_in_provider,
  };
}
