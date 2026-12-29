import type { FirebaseWebConfig } from "./firebase";
import type {
  AuditEntry,
  AuthUser,
  CheckIn,
  DangerLevel,
  RescueCase,
  ResourcesPayload,
  Responder,
  TrustedContact,
  UserProfile,
  UserRole,
} from "./types";

type SupportProfile = Pick<Responder, "name" | "station"> & {
  phone: string;
  contactEmail: string;
  operatorEmail: string;
};

export const controlRoomEntry = window.location.pathname.replace(/\/$/, "") === "/control-room";

// EventSource and fetch must use the same session when both portals are open.
export function portalPath(path: string) {
  return controlRoomEntry ? `${path}${path.includes("?") ? "&" : "?"}portal=operator` : path;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(portalPath(path), {
    ...init,
    credentials: "same-origin",
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const result = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) {
    throw new Error(result?.error || `Request failed (${response.status}).`);
  }
  if (result === null) {
    throw new Error("The server returned an empty response.");
  }
  return result as T;
}

const json = (method: "POST" | "PUT" | "PATCH" | "DELETE", body?: unknown): RequestInit => ({
  method,
  ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
});

export const rescueApi = {
  session: () =>
    request<{ authenticated: false } | { authenticated: true; email?: string; user: AuthUser }>(
      "/api/auth/session",
    ),

  authProviders: () =>
    request<{ googleEnabled: boolean; firebaseEnabled: boolean; firebaseConfig?: FirebaseWebConfig }>("/api/auth/providers"),

  firebaseLogin: (idToken: string) =>
    request<{ authenticated: true; user: AuthUser }>(
      "/api/auth/firebase",
      json("POST", { idToken }),
    ),

  linkFirebase: (idToken: string) =>
    request<{ linked: true }>("/api/auth/firebase/link", json("POST", { idToken })),

  register: (body: { name: string; email: string; password: string; role?: UserRole }) =>
    request<{ authenticated: true; user: AuthUser }>("/api/auth/register", json("POST", body)),

  login: (email: string, password: string, requiredRole: "operator" | "member", station?: string) =>
    request<{ authenticated: true; email?: string; user: AuthUser }>(
      "/api/auth/login",
      json("POST", { email, password, requiredRole, station }),
    ),

  setStation: (station: string) => request<{ station: string }>("/api/auth/station", json("PATCH", { station })),

  logout: () => request<{ authenticated: false }>("/api/auth/logout", json("POST", {})),

  health: () => request<{ status: string }>("/api/health"),

  getProfile: () => request<UserProfile>("/api/profile"),

  updateProfile: (body: Partial<Omit<UserProfile, "id" | "email" | "role" | "station">>) =>
    request<UserProfile>("/api/profile", json("PUT", body)),

  getContacts: () => request<TrustedContact[]>("/api/contacts"),

  createContact: (body: {
    name: string;
    phone: string;
    relationship: string;
    email?: string;
    isPrimary?: boolean;
  }) => request<TrustedContact>("/api/contacts", json("POST", body)),

  updateContact: (
    id: string,
    body: Partial<{
      name: string;
      phone: string;
      relationship: string;
      email: string;
      isPrimary: boolean;
    }>,
  ) => request<TrustedContact>(`/api/contacts/${encodeURIComponent(id)}`, json("PATCH", body)),

  deleteContact: (id: string) =>
    request<{ deleted: true; id: string }>(`/api/contacts/${encodeURIComponent(id)}`, json("DELETE")),

  getCheckIns: () => request<CheckIn[]>("/api/check-ins"),
  voiceStatus: () => request<{ configured: boolean }>("/api/voice"),

  createCheckIn: (body: {
    destination: string;
    durationMinutes: number;
    notes?: string;
    location?: string;
    passcode?: string;
    voiceConsent?: boolean;
    voicePhone?: string;
    voiceLanguage?: "en" | "te";
  }) => request<CheckIn>("/api/check-ins", json("POST", body)),

  verifyCheckIn: (id: string, passcode: string) =>
    request<CheckIn>(`/api/check-ins/${encodeURIComponent(id)}/verify`, json("POST", { passcode })),

  extendCheckIn: (id: string, addMinutes: number) =>
    request<CheckIn>(`/api/check-ins/${encodeURIComponent(id)}/extend`, json("POST", { addMinutes })),

  completeCheckIn: (id: string) =>
    request<CheckIn>(`/api/check-ins/${encodeURIComponent(id)}/complete`, json("POST", {})),

  escalateCheckIn: (id: string) =>
    request<{ checkIn: CheckIn; case: RescueCase }>(
      `/api/check-ins/${encodeURIComponent(id)}/escalate`,
      json("POST", {}),
    ),

  cases: () => request<RescueCase[]>("/api/cases"),

  markCaseRead: (caseId: string) =>
    request<{ caseId: string; isUnread: false }>(`/api/cases/${encodeURIComponent(caseId)}/read`, json("POST", {})),

  createCase: (body: {
    danger: DangerLevel;
    silent: boolean;
    trustedContactIds?: string[];
    trustedContacts?: string[];
    notificationChannels?: string[];
    locationConsent?: boolean;
    recordingConsent?: boolean;
    evidenceConsent?: boolean;
    notes?: string;
    location?: string;
    latitude?: number | null;
    longitude?: number | null;
    batteryPercent?: number | null;
  }) => request<RescueCase>("/api/cases", json("POST", body)),

  updateTelemetry: (
    caseId: string,
    body: {
      location?: string;
      latitude?: number | null;
      longitude?: number | null;
      batteryPercent?: number | null;
      notes?: string;
    },
  ) => request<RescueCase>(`/api/cases/${encodeURIComponent(caseId)}/telemetry`, json("PATCH", body)),

  acknowledge: (caseId: string) =>
    request<RescueCase>(`/api/cases/${encodeURIComponent(caseId)}/acknowledge`, json("POST", {})),

  assign: (caseId: string, responderId: string) =>
    request<RescueCase>(`/api/cases/${encodeURIComponent(caseId)}/assign`, json("POST", { responderId })),

  acceptAssignment: (caseId: string) =>
    request<RescueCase>(`/api/cases/${encodeURIComponent(caseId)}/accept-assignment`, json("POST", {})),

  confirmPoliceAssignment: (caseId: string) =>
    request<RescueCase>(
      `/api/cases/${encodeURIComponent(caseId)}/confirm-police-assignment`,
      json("POST", {}),
    ),

  setResponderStatus: (caseId: string, status: string) =>
    request<RescueCase>(
      `/api/cases/${encodeURIComponent(caseId)}/responder-status`,
      json("PATCH", { status }),
    ),

  confirmPoliceStatus: (caseId: string) =>
    request<RescueCase>(
      `/api/cases/${encodeURIComponent(caseId)}/confirm-police-status`,
      json("POST", {}),
    ),

  sendMessage: (caseId: string, text: string) =>
    request<RescueCase>(`/api/cases/${encodeURIComponent(caseId)}/messages`, json("POST", { text })),

  closeCase: (caseId: string) =>
    request<RescueCase>(`/api/cases/${encodeURIComponent(caseId)}/close`, json("POST", {})),

  responders: () => request<Responder[]>("/api/responders"),

  addResponder: (body: SupportProfile) =>
    request<Responder>("/api/responders", json("POST", body)),

  updateResponder: (id: string, body: SupportProfile) =>
    request<Responder>(`/api/responders/${encodeURIComponent(id)}`, json("PATCH", body)),

  verifyResponder: (responderId: string) =>
    request<Responder>(`/api/responders/${encodeURIComponent(responderId)}/verify`, json("POST", {})),

  audit: (caseId?: string) =>
    request<AuditEntry[]>(
      caseId ? `/api/audit?caseId=${encodeURIComponent(caseId)}` : "/api/audit",
    ),

  resources: () => request<ResourcesPayload>("/api/resources"),
};
