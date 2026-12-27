import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const adminAppName = "rescue-firebase-auth";

export function isFirebaseAdminConfigured(env = process.env) {
  return Boolean(
    env.FIREBASE_PROJECT_ID?.trim()
      && env.FIREBASE_CLIENT_EMAIL?.trim()
      && env.FIREBASE_PRIVATE_KEY?.trim(),
  ) && (
    !env.VITE_FIREBASE_PROJECT_ID
      || env.VITE_FIREBASE_PROJECT_ID.trim() === env.FIREBASE_PROJECT_ID.trim()
  );
}

export async function verifyFirebaseGoogleToken(idToken, env = process.env) {
  if (!isFirebaseAdminConfigured(env)) {
    throw new Error("Firebase Admin is not configured.");
  }

  const app = getApps().find((item) => item.name === adminAppName) ?? initializeApp({
    credential: cert({
      projectId: env.FIREBASE_PROJECT_ID.trim(),
      clientEmail: env.FIREBASE_CLIENT_EMAIL.trim(),
      privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
    }),
    projectId: env.FIREBASE_PROJECT_ID.trim(),
  }, adminAppName);
  const decoded = await getAuth(app).verifyIdToken(idToken);
  return {
    uid: decoded.uid,
    email: decoded.email,
    name: decoded.name,
    emailVerified: decoded.email_verified === true,
    provider: decoded.firebase?.sign_in_provider,
  };
}
