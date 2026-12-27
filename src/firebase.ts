import { getApp, getApps, initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const firebaseClientConfigured = Object.values(firebaseConfig).every(
  (value) => typeof value === "string" && value.trim().length > 0,
);

export async function signInWithGoogle(): Promise<string> {
  if (!firebaseClientConfigured) {
    throw new Error("Firebase Google sign-in is not configured for this app.");
  }

  const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
  const auth = getAuth(app);
  try {
    const credential = await signInWithPopup(auth, new GoogleAuthProvider());
    return await credential.user.getIdToken();
  } finally {
    if (auth.currentUser) await signOut(auth);
  }
}
