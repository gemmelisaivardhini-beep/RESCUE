export type UserRole = "member" | "operator";

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
};

export type TapPattern = "3_taps" | "5_taps";

export type DangerLevel = "Low" | "Elevated" | "High" | "Critical";
export type ProfileDangerLevel = "high" | "critical";

export type NotifyChannels = {
  push: boolean;
  sms: boolean;
  whatsapp: boolean;
};

export type PrivacyConsents = {
  shareLocation: boolean;
  captureAudio: boolean;
  capturePhoto: boolean;
};

export type UserProfile = {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  phone: string;
  safeWord: string;
  tapPattern: TapPattern;
  silentAlert: boolean;
  defaultDangerLevel: ProfileDangerLevel;
  notifyChannels: NotifyChannels;
  consents: PrivacyConsents;
  quickExitUrl: string;
};

export type TrustedContact = {
  id: string;
  name: string;
  phone: string;
  relationship: string;
  email: string;
  isPrimary: boolean;
  createdAt: string;
  updatedAt: string;
};

export type CheckInStatus = "active" | "safe" | "escalated";

export type CheckIn = {
  id: string;
  userId: string;
  userName?: string;
  userPhone?: string;
  destination: string;
  durationMinutes: number;
  notes: string;
  location: string;
  status: CheckInStatus;
  caseId: string | null;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  nextCheckAt: string | null;
  lastCheckAt: string | null;
  requiresPasscode: boolean;
  voiceCallsEnabled: boolean;
  voicePhone: string | null;
  lastCallStatus: string | null;
};

export type CaseAction = {
  id: string;
  at: string;
  actor: string;
  label: string;
};

export type CaseChatMessage = {
  id: string;
  from: string;
  senderRole?: UserRole;
  text: string;
  at: string;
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
  phone?: string;
  contactEmail?: string;
  operatorUserId?: string;
  operatorEmail?: string;
};

export type OperatorAccount = {
  id: string;
  name: string;
  email: string;
  linkedResponderId: string | null;
};

export type TrustedContactSnapshot = {
  name: string;
  phone: string;
  relationship: string;
  email: string;
  isPrimary: boolean;
};

export type RescueCase = {
  id: string;
  userId?: string;
  userPhone?: string;
  createdAt: string;
  updatedAt: string;
  danger: DangerLevel;
  status: "received" | "acknowledged" | "assigned" | "in-progress" | "resolved";
  silent: boolean;
  profileName: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  notes: string;
  trustedContacts: string[];
  trustedContactDetails: TrustedContactSnapshot[];
  notificationChannels: string[];
  batteryPercent: number | null;
  locationConsent: boolean;
  recordingConsent: boolean;
  evidenceConsent: boolean;
  responderId?: string;
  isUnread?: boolean;
  assignedResponder?: Responder | null;
  assignmentHasOperatorAccount?: boolean;
  assignmentAcceptedAt?: string | null;
  assignmentAcceptedBy?: string | null;
  responderAction: string;
  policeConfirmed: boolean;
  officialActionConfirmed: boolean;
  actions: CaseAction[];
  chat: CaseChatMessage[];
};

export type AuditEntry = {
  id: string;
  caseId: string | null;
  actor: string;
  label: string;
  at: string;
};

export type ResourceCategory = {
  id: string;
  title: string;
  description: string;
};

export type HelplineResource = {
  id: string;
  category: string;
  name: string;
  phone: string;
  textLine?: string;
  availability: string;
  languages: string;
  description: string;
  website?: string;
};

export type SafetyChecklistGroup = {
  id: string;
  category: string;
  title: string;
  items: string[];
};

export type ResourcesPayload = {
  categories: ResourceCategory[];
  helplines: HelplineResource[];
  safetyChecklist: SafetyChecklistGroup[];
};
