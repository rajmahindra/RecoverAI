export type UserRole = 'patient' | 'doctor' | 'admin';

export type SupportedLanguage = 'en' | 'te' | 'hi' | 'ta' | 'kn';

export type RiskLevel = 'GREEN' | 'YELLOW' | 'RED';

export type AlertStatus =
  | 'new'
  | 'acknowledged'
  | 'contacting'
  | 'escalated'
  | 'resolved';

export type TaskStatus = 'pending' | 'completed' | 'skipped' | 'missed' | 'snoozed';

export type TaskCategory =
  | 'medication'
  | 'wound_care'
  | 'activity'
  | 'diet'
  | 'hydration'
  | 'check_in'
  | 'appointment';

export type PlanStatus = 'draft' | 'pending_review' | 'conflict_hold' | 'verified' | 'archived';

export type NonResponseStage =
  | 'ok'
  | 'reminder_1'
  | 'reminder_2'
  | 'escalated_to_care_team';

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  avatarUrl?: string;
  preferredLanguage: SupportedLanguage;
  phone?: string;
  isDemo: boolean;
  active: boolean;
  consentAcceptedAt?: string;
  createdAt: string;
}

export interface SurgeryDetail {
  id: string;
  patientId: string;
  surgeryType: string;
  surgeryDate: string; // ISO date
  hospitalName: string;
  surgeonName: string;
  recoveryDurationDays: number;
  warningSignProtocol: string[];
  notes?: string;
}

export interface MedicalCondition {
  id: string;
  patientId: string;
  conditionName: string;
  severity: 'mild' | 'moderate' | 'chronic';
  managementNotes: string;
}

export interface PatientProfile {
  id: string;
  userId: string;
  patientCode: string; // e.g. PT-1001
  name: string;
  age: number;
  gender: 'Female' | 'Male' | 'Other';
  phone: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  assignedDoctorId: string;
  preferredLanguage: SupportedLanguage;
  avatarUrl?: string;
  isDemo: boolean;
  currentRiskLevel: RiskLevel;
  riskOverrideByDoctor?: {
    level: RiskLevel;
    reason: string;
    doctorName: string;
    overriddenAt: string;
  };
  checkInReminderTime: string; // "21:00"
  reminderIntervalMinutes: number;
  notificationPrefs: {
    inApp: boolean;
    email: boolean;
    sms: boolean;
  };
  lastSuccessfulCheckInAt?: string;
  missedCheckInCount: number;
  consentAcceptedAt?: string;
}

export interface DoctorProfile {
  id: string;
  userId: string;
  name: string;
  specialty: string;
  licenseLabel: string;
  hospital: string;
  phone: string;
  avatarUrl?: string;
  isDemo: boolean;
}

export interface MedicationItem {
  id: string;
  patientId: string;
  planId: string;
  name: string;
  dosage: string;
  frequency: string;
  timing: string[]; // e.g. ["08:00", "20:00"]
  durationDays: number;
  instructions: string;
  sourceCondition?: string;
  verifiedByDoctor: boolean;
  needsClarification?: boolean;
  clarificationNote?: string;
}

export interface ExtractedDischargeData {
  medications: Array<{
    name: string;
    dosage: string;
    frequency: string;
    timing: string[];
    durationDays: number | null;
    instructions: string;
    unclear: boolean;
    clarificationQuestion?: string;
    sourceCondition?: string;
  }>;
  woundCareInstructions: string[];
  activityRestrictions: string[];
  dietRecommendations: string[];
  followUpDates: Array<{
    date: string;
    purpose: string;
    location?: string;
  }>;
  emergencyWarningSigns: string[];
  unclearItems: string[];
  potentialConflicts: Array<{
    category: 'medication' | 'diet' | 'activity' | 'missing_info';
    description: string;
    severity: 'moderate' | 'high';
  }>;
  sourceSummary: string;
}

export interface DischargeDocument {
  id: string;
  patientId: string;
  uploadedByUserId: string;
  uploadedByName: string;
  fileName: string;
  documentType: 'pdf' | 'image' | 'text';
  conditionLabel?: string;
  rawTextExcerpt: string;
  extractedData?: ExtractedDischargeData;
  status: 'processing' | 'extracted' | 'verified' | 'error';
  uploadedAt: string;
}

export interface RecoveryPlan {
  id: string;
  patientId: string;
  title: string;
  status: PlanStatus;
  verifiedByDoctorId?: string;
  verifiedByDoctorName?: string;
  verifiedAt?: string;
  woundCareInstructions: string[];
  activityRestrictions: string[];
  dietRecommendations: string[];
  emergencyWarningSigns: string[];
  clarificationNotes: string[];
  clinicalNotes?: string;
  sourceDocumentIds: string[];
  updatedAt: string;
  createdAt: string;
}

export interface DailyTask {
  id: string;
  patientId: string;
  planId: string;
  recoveryDay: number;
  scheduledDate: string; // YYYY-MM-DD
  scheduledTime: string; // HH:mm
  category: TaskCategory;
  title: string;
  description: string;
  status: TaskStatus;
  completedAt?: string;
  snoozedUntil?: string;
  medicationId?: string;
}

export interface SymptomAnswers {
  painLevel: number; // 0-10
  hasFever: boolean;
  temperatureC?: number;
  hasSwelling: boolean;
  woundRedness: boolean;
  unusualDischargeOrBleeding: boolean;
  appetite: 'good' | 'fair' | 'poor';
  sleepQuality: 'good' | 'fair' | 'poor';
  difficultyBreathing: boolean;
  chestPain: boolean;
  faintingOrConfusion: boolean;
  takingMedicines: boolean;
  freeTextNotes: string;
}

export interface DailyCheckIn {
  id: string;
  patientId: string;
  recoveryDay: number;
  timestamp: string;
  language: SupportedLanguage;
  answers: SymptomAnswers;
  riskClassification: RiskLevel;
  riskReasons: string[];
  aiSummary?: string;
  recommendedAction: string;
  emergencyGuidanceTriggered: boolean;
  dataSource: 'patient_reported' | 'clinician_confirmed';
  transcript?: Array<{ role: 'ai' | 'patient'; text: string; timestamp: string }>;
}

export interface SymptomRecord {
  id: string;
  patientId: string;
  checkInId: string;
  symptomName: string;
  severity: 'mild' | 'moderate' | 'severe';
  reportedAt: string;
  source: 'patient_reported' | 'clinician_confirmed';
}

export interface AlertItem {
  id: string;
  patientId: string;
  patientCode: string;
  patientName: string;
  surgeryType: string;
  reportedSymptoms: string[];
  riskCategory: RiskLevel;
  reason: string;
  recommendedNextAction: string;
  status: AlertStatus;
  alertType: 'symptom' | 'non_response' | 'conflict';
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
  resolutionNote?: string;
  isDemo: boolean;
}

export interface NotificationItem {
  id: string;
  recipientUserId: string;
  patientId?: string;
  channel: 'in_app' | 'email' | 'sms';
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'urgent';
  read: boolean;
  deliveryStatus: 'delivered' | 'queued_external_not_configured';
  createdAt: string;
}

export interface AppointmentItem {
  id: string;
  patientId: string;
  doctorId: string;
  doctorName: string;
  title: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  location: string;
  type: 'follow_up' | 'wound_check' | 'physio' | 'teleconsult';
  status: 'upcoming' | 'completed' | 'cancelled';
  notes?: string;
}

export interface DoctorNote {
  id: string;
  patientId: string;
  doctorId: string;
  doctorName: string;
  content: string;
  observationType: 'clinician_confirmed' | 'care_instruction' | 'follow_up_call';
  createdAt: string;
}

export interface ClinicalConflict {
  id: string;
  patientId: string;
  patientName: string;
  conditions: string[];
  category: 'medication' | 'diet' | 'activity' | 'missing_info';
  title: string;
  description: string;
  conflictingSources: string[];
  clarificationRequest: string;
  severity: 'moderate' | 'high';
  status: 'open' | 'clarification_sent' | 'resolved';
  resolutionNote?: string;
  resolvedByDoctorName?: string;
  resolvedAt?: string;
  blocksPlanActivation: boolean;
  createdAt: string;
}

export interface RecoveryReport {
  id: string;
  patientId: string;
  periodLabel: string;
  generatedAt: string;
  generatedBy: string;
  summaryText: string;
  averagePain: number;
  maxTemperatureC: number;
  medicationAdherencePct: number;
  checkInCompletionPct: number;
  alertCount: number;
}

export interface AuditLog {
  id: string;
  actorUserId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  timestamp: string;
}

export interface AppSettings {
  demoMode: boolean;
  nonResponseFirstReminderMinutes: number;
  nonResponseSecondReminderMinutes: number;
  nonResponseEscalationMinutes: number;
  emailProviderConfigured: boolean;
  smsProviderConfigured: boolean;
  emergencyPhoneLabel: string;
}

export interface PatientFullBundle {
  patient: PatientProfile;
  surgery: SurgeryDetail | null;
  conditions: MedicalCondition[];
  doctor: DoctorProfile | null;
  activePlan: RecoveryPlan | null;
  pendingPlans: RecoveryPlan[];
  documents: DischargeDocument[];
  medications: MedicationItem[];
  tasks: DailyTask[];
  checkIns: DailyCheckIn[];
  symptoms: SymptomRecord[];
  alerts: AlertItem[];
  appointments: AppointmentItem[];
  notes: DoctorNote[];
  conflicts: ClinicalConflict[];
  notifications: NotificationItem[];
  nonResponse: {
    stage: NonResponseStage;
    hoursSinceLastCheckIn: number;
    label: string;
    description: string;
  };
  metrics: {
    recoveryDay: number;
    progressPct: number;
    medicationAdherencePct: number;
    taskCompletionPct: number;
    checkInCompletionPct: number;
    missedTasksCount: number;
    completedTasksCount: number;
    pendingTasksCount: number;
  };
}
