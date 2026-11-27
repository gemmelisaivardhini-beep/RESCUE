export type DangerLevel = "Low" | "Elevated" | "High" | "Critical";
export type CaseAction = {
  id: string;
  at: string;
  actor: string;
  label: string;
};
export type Responder = {
  id: string;
  name: string;
  role: string;
  station: string;
  region: string;
  availability: string;
  verified: boolean;
  kind: "control" | "police" | "emergency";
  officialId: string;
};
export type RescueCase = {
  id: string;
  createdAt: string;
  updatedAt: string;
  danger: DangerLevel;
  status: "received" | "acknowledged" | "assigned" | "in-progress" | "resolved";
  silent: boolean;
  profileName: string;
  location: string;
  trustedContacts: string[];
  notificationChannels: string[];
  batteryPercent: number | null;
  locationConsent: boolean;
  recordingConsent: boolean;
  evidenceConsent: boolean;
  responderId?: string;
  responderAction: string;
  policeConfirmed: boolean;
  officialActionConfirmed: boolean;
  actions: CaseAction[];
  chat: { id: string; from: string; text: string; at: string }[];
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const result = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok) {
    throw new Error(result?.error || `Request failed (${response.status}).`);
  }
  if (result === null) throw new Error("The demo API returned an empty response.");
  return result as T;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  body: JSON.stringify(body),
});

export const rescueApi = {
  session: () => request<{ authenticated: boolean; email?: string }>("/api/auth/session"),
  authProviders: () => request<{ googleEnabled: boolean }>("/api/auth/providers"),
  login: (email: string, password: string) => request<{ authenticated: true; email: string }>(
    "/api/auth/login",
    json({ email, password }),
  ),
  logout: () => request<{ authenticated: false }>("/api/auth/logout", json({})),
  health: () => request<{ status: string; mode: string; externalIntegrations: boolean }>("/api/health"),
  cases: () => request<RescueCase[]>("/api/cases"),
  responders: () => request<Responder[]>("/api/responders"),
  createCase: (body: {
    danger: DangerLevel;
    silent: boolean;
    trustedContacts: string[];
    notificationChannels: string[];
    locationConsent: boolean;
    recordingConsent: boolean;
    evidenceConsent: boolean;
  }) => request<RescueCase>("/api/cases", json(body)),
  acknowledge: (caseId: string) => request<RescueCase>(`/api/cases/${encodeURIComponent(caseId)}/acknowledge`, json({})),
  assign: (caseId: string, responderId: string) => request<RescueCase>(
    `/api/cases/${encodeURIComponent(caseId)}/assign`,
    json({ responderId }),
  ),
  confirmPoliceAssignment: (caseId: string) => request<RescueCase>(
    `/api/cases/${encodeURIComponent(caseId)}/confirm-police-assignment`,
    json({}),
  ),
  setResponderStatus: (caseId: string, status: string) => request<RescueCase>(
    `/api/cases/${encodeURIComponent(caseId)}/responder-status`,
    { ...json({ status }), method: "PATCH" },
  ),
  confirmPoliceStatus: (caseId: string) => request<RescueCase>(
    `/api/cases/${encodeURIComponent(caseId)}/confirm-police-status`,
    json({}),
  ),
  sendMessage: (caseId: string, text: string) => request<RescueCase>(
    `/api/cases/${encodeURIComponent(caseId)}/messages`,
    json({ text }),
  ),
  closeCase: (caseId: string) => request<RescueCase>(
    `/api/cases/${encodeURIComponent(caseId)}/close`,
    json({}),
  ),
  addResponder: (name: string) => request<Responder>("/api/responders", json({ name })),
  verifyResponder: (responderId: string) => request<Responder>(
    `/api/responders/${encodeURIComponent(responderId)}/verify`,
    json({}),
  ),
};
