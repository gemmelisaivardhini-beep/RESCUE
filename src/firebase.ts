import { getApps, initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";

export type FirebaseWebConfig = {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
};

// Load the shared public settings before the user clicks so the popup opens
// during the click itself, even on a frontend hosted separately from the API.
export function configureFirebase(config?: FirebaseWebConfig): boolean {
  if (!config || ![config.apiKey, config.authDomain, config.projectId, config.appId].every(
    (value) => typeof value === "string" && value.trim().length > 0,
  )) {
    return false;
  }
  const existing = getApps().find((app) => app.name === "[DEFAULT]");
  if (existing) return existing.options.appId === config.appId && existing.options.projectId === config.projectId;
  initializeApp(config);
  return true;
}

export async function signInWithGoogle(): Promise<string> {
  const auth = getAuth();
  try {
    const credential = await signInWithPopup(auth, new GoogleAuthProvider());
    return await credential.user.getIdToken();
  } finally {
    if (auth.currentUser) await signOut(auth);
  }
}
