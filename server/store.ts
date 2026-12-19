import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AlertItem,
  AppSettings,
  AppointmentItem,
  AuditLog,
  ClinicalConflict,
  DailyCheckIn,
  DailyTask,
  DischargeDocument,
  DoctorNote,
  DoctorProfile,
  MedicalCondition,
  MedicationItem,
  NotificationItem,
  PatientFullBundle,
  PatientProfile,
  RecoveryPlan,
  RecoveryReport,
  SurgeryDetail,
  SymptomRecord,
  User,
  UserRole,
} from '../src/types/clinical';
import {
  calculateAdherenceAndProgress,
  calculateRecoveryDay,
  detectNonResponseStatus,
} from '../src/utils/clinicalRules';

interface StoredAuthRecord {
  userId: string;
  passwordSalt: string;
  passwordHash: string;
}

export interface CareDatabase {
  users: User[];
  authRecords: StoredAuthRecord[];
  patients: PatientProfile[];
  doctors: DoctorProfile[];
  surgeries: SurgeryDetail[];
  conditions: MedicalCondition[];
  documents: DischargeDocument[];
  recoveryPlans: RecoveryPlan[];
  medications: MedicationItem[];
  dailyTasks: DailyTask[];
  dailyCheckIns: DailyCheckIn[];
  symptoms: SymptomRecord[];
  alerts: AlertItem[];
  notifications: NotificationItem[];
  appointments: AppointmentItem[];
  doctorNotes: DoctorNote[];
  clinicalConflicts: ClinicalConflict[];
  recoveryReports: RecoveryReport[];
  auditLogs: AuditLog[];
  settings: AppSettings;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'care_store.json');

export const DEMO_AVATARS = {
  doctor: '/src/assets/images/avatar_doctor_kapoor_1797667918316.jpg',
  meera: '/src/assets/images/avatar_patient_meera_1797667917989.jpg',
  arjun: '/src/assets/images/avatar_patient_arjun_1797667917794.jpg',
  ravi: '/src/assets/images/avatar_patient_ravi_1797667918610.jpg',
};

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

export function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

export function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const candidate = crypto.scryptSync(password, salt, 64);
  const stored = Buffer.from(storedHash, 'hex');
  if (candidate.length !== stored.length) return false;
  return crypto.timingSafeEqual(candidate, stored);
}

export interface SessionPayload {
  userId: string;
  role: UserRole;
  exp: number;
}

export function signSessionToken(user: User): string {
  const payload: SessionPayload = {
    userId: user.id,
    role: user.role,
    exp: Date.now() + 1000 * 60 * 60 * 12,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.userId || !parsed.role || typeof parsed.exp !== 'number') return null;
    if (Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isoDaysAgo(days: number, hourUtc = 9, minuteUtc = 0): string {
  const d = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  d.setUTCHours(hourUtc, minuteUtc, 0, 0);
  return d.toISOString();
}

function dateOffset(daysFromToday: number): string {
  const d = new Date(Date.now() + daysFromToday * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function hoursAgoIso(hours: number): string {
  return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
}

export function createSeedDatabase(): CareDatabase {
  const today = dateOffset(0);
  const nowIso = new Date().toISOString();

  const users: User[] = [
    {
      id: 'user-patient-meera',
      email: 'meera.nair@demo.care',
      name: 'Meera Nair',
      role: 'patient',
      avatarUrl: DEMO_AVATARS.meera,
      preferredLanguage: 'en',
      phone: '+91-98000-10001',
      isDemo: true,
      active: true,
      consentAcceptedAt: isoDaysAgo(3, 10, 0),
      createdAt: isoDaysAgo(3, 10, 0),
    },
    {
      id: 'user-patient-arjun',
      email: 'arjun.rao@demo.care',
      name: 'Arjun Rao',
      role: 'patient',
      avatarUrl: DEMO_AVATARS.arjun,
      preferredLanguage: 'te',
      phone: '+91-98000-10002',
      isDemo: true,
      active: true,
      consentAcceptedAt: isoDaysAgo(4, 9, 0),
      createdAt: isoDaysAgo(4, 9, 0),
    },
    {
      id: 'user-patient-ravi',
      email: 'ravi.verma@demo.care',
      name: 'Ravi Verma',
      role: 'patient',
      avatarUrl: DEMO_AVATARS.ravi,
      preferredLanguage: 'hi',
      phone: '+91-98000-10003',
      isDemo: true,
      active: true,
      consentAcceptedAt: isoDaysAgo(5, 8, 30),
      createdAt: isoDaysAgo(5, 8, 30),
    },
    {
      id: 'user-doctor-sharma',
      email: 'dr.sharma@demo.care',
      name: 'Dr. Priya Sharma',
      role: 'doctor',
      avatarUrl: DEMO_AVATARS.doctor,
      preferredLanguage: 'en',
      phone: '+91-98000-20001',
      isDemo: true,
      active: true,
      consentAcceptedAt: isoDaysAgo(90, 9, 0),
      createdAt: isoDaysAgo(90, 9, 0),
    },
    {
      id: 'user-admin-demo',
      email: 'admin@demo.care',
      name: 'Kiran Desai',
      role: 'admin',
      preferredLanguage: 'en',
      phone: '+91-98000-30001',
      isDemo: true,
      active: true,
      consentAcceptedAt: isoDaysAgo(120, 9, 0),
      createdAt: isoDaysAgo(120, 9, 0),
    },
  ];

  const doctors: DoctorProfile[] = [
    {
      id: 'doc-sharma',
      userId: 'user-doctor-sharma',
      name: 'Dr. Priya Sharma',
      specialty: 'Post-Operative Care & General Surgery',
      licenseLabel: 'Demo Clinician ID · DEMO-MC-4021',
      hospital: 'City Care Multispeciality Hospital (Demo)',
      phone: '+91-98000-20001',
      avatarUrl: DEMO_AVATARS.doctor,
      isDemo: true,
    },
  ];

  const patients: PatientProfile[] = [
    {
      id: 'pat-meera',
      userId: 'user-patient-meera',
      patientCode: 'PT-1001',
      name: 'Meera Nair',
      age: 58,
      gender: 'Female',
      phone: '+91-98000-10001',
      emergencyContactName: 'Anil Nair (Son)',
      emergencyContactPhone: '+91-98000-11001',
      assignedDoctorId: 'doc-sharma',
      preferredLanguage: 'en',
      avatarUrl: DEMO_AVATARS.meera,
      isDemo: true,
      currentRiskLevel: 'GREEN',
      checkInReminderTime: '21:00',
      reminderIntervalMinutes: 60,
      notificationPrefs: { inApp: true, email: true, sms: false },
      lastSuccessfulCheckInAt: hoursAgoIso(6),
      missedCheckInCount: 0,
      consentAcceptedAt: isoDaysAgo(3, 10, 0),
    },
    {
      id: 'pat-arjun',
      userId: 'user-patient-arjun',
      patientCode: 'PT-1002',
      name: 'Arjun Rao',
      age: 36,
      gender: 'Male',
      phone: '+91-98000-10002',
      emergencyContactName: 'Kavya Rao (Spouse)',
      emergencyContactPhone: '+91-98000-11002',
      assignedDoctorId: 'doc-sharma',
      preferredLanguage: 'te',
      avatarUrl: DEMO_AVATARS.arjun,
      isDemo: true,
      currentRiskLevel: 'RED',
      checkInReminderTime: '20:30',
      reminderIntervalMinutes: 45,
      notificationPrefs: { inApp: true, email: true, sms: true },
      lastSuccessfulCheckInAt: hoursAgoIso(3),
      missedCheckInCount: 0,
      consentAcceptedAt: isoDaysAgo(4, 9, 0),
    },
    {
      id: 'pat-ravi',
      userId: 'user-patient-ravi',
      patientCode: 'PT-1003',
      name: 'Ravi Verma',
      age: 67,
      gender: 'Male',
      phone: '+91-98000-10003',
      emergencyContactName: 'Sunita Verma (Daughter)',
      emergencyContactPhone: '+91-98000-11003',
      assignedDoctorId: 'doc-sharma',
      preferredLanguage: 'hi',
      avatarUrl: DEMO_AVATARS.ravi,
      isDemo: true,
      currentRiskLevel: 'YELLOW',
      checkInReminderTime: '20:00',
      reminderIntervalMinutes: 60,
      notificationPrefs: { inApp: true, email: true, sms: true },
      lastSuccessfulCheckInAt: hoursAgoIso(44),
      missedCheckInCount: 2,
      consentAcceptedAt: isoDaysAgo(5, 8, 30),
    },
  ];

  const surgeries: SurgeryDetail[] = [
    {
      id: 'surg-meera',
      patientId: 'pat-meera',
      surgeryType: 'Right Total Knee Replacement',
      surgeryDate: dateOffset(-2),
      hospitalName: 'City Care Multispeciality Hospital (Demo)',
      surgeonName: 'Dr. Priya Sharma',
      recoveryDurationDays: 28,
      warningSignProtocol: [
        'Increasing redness, warmth, or drainage around knee incision',
        'Temperature >= 38.5°C',
        'Sudden calf swelling or severe calf pain',
        'Chest pain or shortness of breath (seek emergency care immediately)',
      ],
    },
    {
      id: 'surg-arjun',
      patientId: 'pat-arjun',
      surgeryType: 'Laparoscopic Appendectomy',
      surgeryDate: dateOffset(-3),
      hospitalName: 'City Care Multispeciality Hospital (Demo)',
      surgeonName: 'Dr. Priya Sharma',
      recoveryDurationDays: 14,
      warningSignProtocol: [
        'Worsening abdominal pain (>= 7/10) or rapidly rising pain',
        'Persistent fever >= 38.0°C or high fever >= 38.5°C',
        'Spreading redness, swelling, or pus discharge around port sites',
        'Repeated vomiting or difficulty breathing',
      ],
    },
    {
      id: 'surg-ravi',
      patientId: 'pat-ravi',
      surgeryType: 'Coronary Artery Bypass Graft (CABG)',
      surgeryDate: dateOffset(-4),
      hospitalName: 'City Care Heart Institute (Demo)',
      surgeonName: 'Dr. Priya Sharma',
      recoveryDurationDays: 42,
      warningSignProtocol: [
        'Any new chest pain, pressure, or shortness of breath (emergency)',
        'Dizziness, fainting, or sudden confusion',
        'Sternal wound redness, clicking, or discharge',
        'Weight gain > 1.5 kg in 24 hours or ankle swelling',
      ],
    },
  ];

  const conditions: MedicalCondition[] = [
    {
      id: 'cond-meera-1',
      patientId: 'pat-meera',
      conditionName: 'Osteoarthritis (Right Knee)',
      severity: 'moderate',
      managementNotes: 'Follow scheduled physiotherapy and avoid twisting the knee.',
    },
    {
      id: 'cond-arjun-1',
      patientId: 'pat-arjun',
      conditionName: 'No chronic comorbidities',
      severity: 'mild',
      managementNotes: 'Routine post-laparoscopic monitoring.',
    },
    {
      id: 'cond-ravi-1',
      patientId: 'pat-ravi',
      conditionName: 'Type 2 Diabetes Mellitus',
      severity: 'chronic',
      managementNotes: 'Requires low-sugar, glycemic-controlled meals and blood glucose checks.',
    },
    {
      id: 'cond-ravi-2',
      patientId: 'pat-ravi',
      conditionName: 'Hypertension',
      severity: 'chronic',
      managementNotes: 'Strict low-sodium diet and daily blood pressure log.',
    },
    {
      id: 'cond-ravi-3',
      patientId: 'pat-ravi',
      conditionName: 'Coronary Artery Disease',
      severity: 'chronic',
      managementNotes: 'On antiplatelet therapy; verify any added pain relievers with clinician.',
    },
  ];

  const recoveryPlans: RecoveryPlan[] = [
    {
      id: 'plan-meera',
      patientId: 'pat-meera',
      title: 'Post-Knee Replacement Recovery Plan',
      status: 'verified',
      verifiedByDoctorId: 'doc-sharma',
      verifiedByDoctorName: 'Dr. Priya Sharma',
      verifiedAt: isoDaysAgo(2, 16, 0),
      woundCareInstructions: [
        'Keep the waterproof dressing dry and clean until your Day 7 check.',
        'Apply a cloth-wrapped ice pack for 15 minutes after walking exercises.',
      ],
      activityRestrictions: [
        'Use your walker for two gentle 10-minute hallway walks daily.',
        'Do not kneel or sit on very low chairs for 6 weeks.',
        'Complete gentle ankle pumps every two hours while resting.',
      ],
      dietRecommendations: [
        'Have balanced high-protein, high-fiber meals (dal, eggs/paneer, soft vegetables).',
        'Drink 6 to 8 glasses of plain water through the day unless advised otherwise.',
      ],
      emergencyWarningSigns: [
        'Chest pain or sudden shortness of breath — call emergency services immediately.',
        'Fever of 38.5°C or higher.',
        'Severe calf swelling, spreading wound redness, or unusual drainage.',
      ],
      clarificationNotes: [],
      sourceDocumentIds: ['doc-meera-1'],
      createdAt: isoDaysAgo(2, 14, 0),
      updatedAt: isoDaysAgo(2, 16, 0),
    },
    {
      id: 'plan-arjun',
      patientId: 'pat-arjun',
      title: 'Post-Appendectomy Recovery Plan',
      status: 'verified',
      verifiedByDoctorId: 'doc-sharma',
      verifiedByDoctorName: 'Dr. Priya Sharma',
      verifiedAt: isoDaysAgo(3, 15, 30),
      woundCareInstructions: [
        'Keep the three small abdominal incision dressings clean and dry.',
        'Do not soak in a bath or scrub directly over the surgical glue/strips.',
      ],
      activityRestrictions: [
        'Short easy walks around the home are encouraged to ease gas discomfort.',
        'Avoid lifting anything heavier than 4 kg for 2 weeks.',
      ],
      dietRecommendations: [
        'Eat light soft foods (khichdi, soups, toast, yogurt) in small portions.',
        'Sip oral water steadily across the day.',
      ],
      emergencyWarningSigns: [
        'Pain rapidly increasing or reaching 8/10.',
        'Fever of 38.5°C or persistent fever above 38.0°C.',
        'Pus, spreading redness, or bleeding from incision sites.',
        'Difficulty breathing or fainting.',
      ],
      clarificationNotes: [],
      sourceDocumentIds: ['doc-arjun-1'],
      createdAt: isoDaysAgo(3, 13, 0),
      updatedAt: isoDaysAgo(3, 15, 30),
    },
    {
      id: 'plan-ravi',
      patientId: 'pat-ravi',
      title: 'CABG Recovery Plan (Multi-Condition Review)',
      status: 'conflict_hold',
      woundCareInstructions: [
        'Wash chest incision gently with mild soap and pat dry with a clean towel.',
        'Do not apply creams or powders directly onto the surgical line.',
      ],
      activityRestrictions: [
        'Verified interim rule: Hold strenuous movement until clinician resolves rest vs walking conflict.',
      ],
      dietRecommendations: [
        'Verified interim rule: Follow diabetic low-sugar, low-sodium meals pending nutrition clarification.',
      ],
      emergencyWarningSigns: [
        'New chest pain or tightness — call emergency services immediately.',
        'Sudden shortness of breath, fainting, or uncontrolled bleeding.',
        'Fever >= 38.5°C or sternal incision separation.',
      ],
      clarificationNotes: [
        'Conflicting discharge instructions detected across Cardiac, Diabetes, and Pain sheets. Plan updates remain paused until Dr. Sharma resolves open conflicts.',
      ],
      sourceDocumentIds: ['doc-ravi-1', 'doc-ravi-2'],
      createdAt: isoDaysAgo(4, 11, 0),
      updatedAt: isoDaysAgo(4, 14, 0),
    },
  ];

  const documents: DischargeDocument[] = [
    {
      id: 'doc-meera-1',
      patientId: 'pat-meera',
      uploadedByUserId: 'user-doctor-sharma',
      uploadedByName: 'Dr. Priya Sharma',
      fileName: 'knee_replacement_discharge_demo.txt',
      documentType: 'text',
      conditionLabel: 'Right Total Knee Replacement',
      rawTextExcerpt:
        'Patient discharged stable post right TKR. Paracetamol 650 mg twice daily after food for 7 days. Aspirin 75 mg once daily morning after breakfast for 14 days (DVT prophylaxis). Keep dressing dry. Gentle walker ambulation 10 min twice daily.',
      status: 'verified',
      uploadedAt: isoDaysAgo(2, 13, 0),
    },
    {
      id: 'doc-arjun-1',
      patientId: 'pat-arjun',
      uploadedByUserId: 'user-doctor-sharma',
      uploadedByName: 'Dr. Priya Sharma',
      fileName: 'appendectomy_discharge_demo.txt',
      documentType: 'text',
      conditionLabel: 'Laparoscopic Appendectomy',
      rawTextExcerpt:
        'Laparoscopic appendectomy completed without complication. Amoxicillin-Clavulanate 625 mg twice daily after meals for 5 days. Paracetamol 500 mg as needed (max 3/day). Light diet. No lifting >4 kg for 14 days.',
      status: 'verified',
      uploadedAt: isoDaysAgo(3, 12, 0),
    },
    {
      id: 'doc-ravi-1',
      patientId: 'pat-ravi',
      uploadedByUserId: 'user-patient-ravi',
      uploadedByName: 'Ravi Verma',
      fileName: 'cardiac_bypass_summary_demo.txt',
      documentType: 'text',
      conditionLabel: 'CABG + Hypertension',
      rawTextExcerpt:
        'Discharge post CABG. Aspirin 75 mg daily morning. Low-sodium cardiac diet. Encourage 15-minute light hallway walk twice daily. Salted electrolyte broth recommended if dizzy.',
      status: 'extracted',
      uploadedAt: isoDaysAgo(4, 10, 0),
    },
    {
      id: 'doc-ravi-2',
      patientId: 'pat-ravi',
      uploadedByUserId: 'user-patient-ravi',
      uploadedByName: 'Ravi Verma',
      fileName: 'diabetes_pain_note_demo.txt',
      documentType: 'text',
      conditionLabel: 'Diabetes + Pain Clinic Note',
      rawTextExcerpt:
        'Metformin 500 mg after dinner (verify restart date). Sweet fruit juice for energy if appetite low. Ibuprofen (dosage unclear) if chest wall sore. Strict bed rest first week.',
      status: 'extracted',
      uploadedAt: isoDaysAgo(4, 10, 30),
    },
  ];

  const medications: MedicationItem[] = [
    {
      id: 'med-meera-1',
      patientId: 'pat-meera',
      planId: 'plan-meera',
      name: 'Paracetamol',
      dosage: '650 mg',
      frequency: 'Twice daily after food',
      timing: ['08:00', '20:00'],
      durationDays: 7,
      instructions: 'Take after breakfast and dinner for post-op comfort.',
      verifiedByDoctor: true,
    },
    {
      id: 'med-meera-2',
      patientId: 'pat-meera',
      planId: 'plan-meera',
      name: 'Aspirin (DVT Prophylaxis)',
      dosage: '75 mg',
      frequency: 'Once daily',
      timing: ['08:30'],
      durationDays: 14,
      instructions: 'Take after morning meal with a full glass of water.',
      verifiedByDoctor: true,
    },
    {
      id: 'med-arjun-1',
      patientId: 'pat-arjun',
      planId: 'plan-arjun',
      name: 'Amoxicillin-Clavulanate',
      dosage: '625 mg',
      frequency: 'Twice daily after meals',
      timing: ['08:00', '20:00'],
      durationDays: 5,
      instructions: 'Complete the full prescribed antibiotic course.',
      verifiedByDoctor: true,
    },
    {
      id: 'med-arjun-2',
      patientId: 'pat-arjun',
      planId: 'plan-arjun',
      name: 'Paracetamol',
      dosage: '500 mg',
      frequency: 'As advised for pain',
      timing: ['14:00'],
      durationDays: 5,
      instructions: 'Do not exceed doctor-prescribed daily limit.',
      verifiedByDoctor: true,
    },
    {
      id: 'med-ravi-1',
      patientId: 'pat-ravi',
      planId: 'plan-ravi',
      name: 'Aspirin (Cardiac Antiplatelet)',
      dosage: '75 mg',
      frequency: 'Once daily morning',
      timing: ['08:00'],
      durationDays: 30,
      instructions: 'Do not stop without cardiologist advice.',
      sourceCondition: 'CABG Discharge Summary',
      verifiedByDoctor: true,
    },
    {
      id: 'med-ravi-2',
      patientId: 'pat-ravi',
      planId: 'plan-ravi',
      name: 'Ibuprofen (Hold — Conflict)',
      dosage: 'Unclear',
      frequency: 'Unclear',
      timing: ['12:00'],
      durationDays: 5,
      instructions: 'Held pending clinician verification due to Aspirin overlap.',
      sourceCondition: 'Pain Clinic Note',
      verifiedByDoctor: false,
      needsClarification: true,
      clarificationNote: 'Missing dosage and potential interaction with Aspirin 75 mg.',
    },
  ];

  const dailyTasks: DailyTask[] = [
    // Meera (Day 3 — mostly completed, GREEN)
    {
      id: 'task-m-1',
      patientId: 'pat-meera',
      planId: 'plan-meera',
      recoveryDay: 3,
      scheduledDate: today,
      scheduledTime: '08:00',
      category: 'medication',
      title: 'Take Paracetamol (650 mg)',
      description: 'Take after breakfast with water.',
      status: 'completed',
      completedAt: hoursAgoIso(7),
      medicationId: 'med-meera-1',
    },
    {
      id: 'task-m-2',
      patientId: 'pat-meera',
      planId: 'plan-meera',
      recoveryDay: 3,
      scheduledDate: today,
      scheduledTime: '08:30',
      category: 'medication',
      title: 'Take Aspirin (75 mg)',
      description: 'Take with a full glass of water after morning meal.',
      status: 'completed',
      completedAt: hoursAgoIso(6.5),
      medicationId: 'med-meera-2',
    },
    {
      id: 'task-m-3',
      patientId: 'pat-meera',
      planId: 'plan-meera',
      recoveryDay: 3,
      scheduledDate: today,
      scheduledTime: '09:00',
      category: 'diet',
      title: 'High-protein breakfast',
      description: 'Warm idli/oats with protein side and water.',
      status: 'completed',
      completedAt: hoursAgoIso(6),
    },
    {
      id: 'task-m-4',
      patientId: 'pat-meera',
      planId: 'plan-meera',
      recoveryDay: 3,
      scheduledDate: today,
      scheduledTime: '10:00',
      category: 'wound_care',
      title: 'Inspect knee dressing',
      description: 'Confirm waterproof bandage stays clean and dry.',
      status: 'completed',
      completedAt: hoursAgoIso(5),
    },
    {
      id: 'task-m-5',
      patientId: 'pat-meera',
      planId: 'plan-meera',
      recoveryDay: 3,
      scheduledDate: today,
      scheduledTime: '16:00',
      category: 'activity',
      title: '10-minute walker walk & icing',
      description: 'Walk slowly indoors, then apply wrapped ice pack for 15 minutes.',
      status: 'pending',
    },
    {
      id: 'task-m-6',
      patientId: 'pat-meera',
      planId: 'plan-meera',
      recoveryDay: 3,
      scheduledDate: today,
      scheduledTime: '20:00',
      category: 'medication',
      title: 'Evening Paracetamol (650 mg)',
      description: 'Take after dinner.',
      status: 'pending',
      medicationId: 'med-meera-1',
    },
    {
      id: 'task-m-7',
      patientId: 'pat-meera',
      planId: 'plan-meera',
      recoveryDay: 3,
      scheduledDate: today,
      scheduledTime: '21:00',
      category: 'check_in',
      title: 'Daily health check-in',
      description: 'Complete your quick evening check-in.',
      status: 'completed',
      completedAt: hoursAgoIso(6),
    },
    // Arjun (Day 4 — RED pain/fever)
    {
      id: 'task-a-1',
      patientId: 'pat-arjun',
      planId: 'plan-arjun',
      recoveryDay: 4,
      scheduledDate: today,
      scheduledTime: '08:00',
      category: 'medication',
      title: 'Take Amoxicillin-Clavulanate (625 mg)',
      description: 'Morning antibiotic dose after light breakfast.',
      status: 'completed',
      completedAt: hoursAgoIso(6),
      medicationId: 'med-arjun-1',
    },
    {
      id: 'task-a-2',
      patientId: 'pat-arjun',
      planId: 'plan-arjun',
      recoveryDay: 4,
      scheduledDate: today,
      scheduledTime: '10:00',
      category: 'wound_care',
      title: 'Check port-site dressings',
      description: 'Note any spreading redness, heat, or unusual discharge.',
      status: 'completed',
      completedAt: hoursAgoIso(4),
    },
    {
      id: 'task-a-3',
      patientId: 'pat-arjun',
      planId: 'plan-arjun',
      recoveryDay: 4,
      scheduledDate: today,
      scheduledTime: '14:00',
      category: 'medication',
      title: 'Afternoon Paracetamol (500 mg)',
      description: 'Only if advised by your care team; do not double doses.',
      status: 'pending',
      medicationId: 'med-arjun-2',
    },
    {
      id: 'task-a-4',
      patientId: 'pat-arjun',
      planId: 'plan-arjun',
      recoveryDay: 4,
      scheduledDate: today,
      scheduledTime: '20:00',
      category: 'medication',
      title: 'Evening Amoxicillin-Clavulanate (625 mg)',
      description: 'Take after light dinner.',
      status: 'pending',
      medicationId: 'med-arjun-1',
    },
    // Ravi (Day 5 — missed check-in + held conflict med)
    {
      id: 'task-r-1',
      patientId: 'pat-ravi',
      planId: 'plan-ravi',
      recoveryDay: 5,
      scheduledDate: today,
      scheduledTime: '08:00',
      category: 'medication',
      title: 'Take Aspirin (75 mg)',
      description: 'Verified cardiac antiplatelet morning dose.',
      status: 'completed',
      completedAt: hoursAgoIso(5),
      medicationId: 'med-ravi-1',
    },
    {
      id: 'task-r-2',
      patientId: 'pat-ravi',
      planId: 'plan-ravi',
      recoveryDay: 5,
      scheduledDate: today,
      scheduledTime: '10:00',
      category: 'wound_care',
      title: 'Gentle sternal incision check',
      description: 'Mild soap rinse and pat dry.',
      status: 'missed',
    },
    {
      id: 'task-r-3',
      patientId: 'pat-ravi',
      planId: 'plan-ravi',
      recoveryDay: 5,
      scheduledDate: today,
      scheduledTime: '20:00',
      category: 'check_in',
      title: 'Daily health check-in (Overdue)',
      description: 'Last completed check-in was 44 hours ago.',
      status: 'missed',
    },
  ];

  const dailyCheckIns: DailyCheckIn[] = [
    // Meera trend: improving pain, normal temp
    {
      id: 'ci-m-1',
      patientId: 'pat-meera',
      recoveryDay: 1,
      timestamp: isoDaysAgo(2, 20, 30),
      language: 'en',
      answers: {
        painLevel: 5,
        hasFever: false,
        temperatureC: 36.9,
        hasSwelling: true,
        woundRedness: false,
        unusualDischargeOrBleeding: false,
        appetite: 'fair',
        sleepQuality: 'fair',
        difficultyBreathing: false,
        chestPain: false,
        faintingOrConfusion: false,
        takingMedicines: true,
        freeTextNotes: 'Mild stiffness around right knee.',
      },
      riskClassification: 'GREEN',
      riskReasons: ['Expected early post-op stiffness managed well with prescribed plan'],
      recommendedAction: 'Continue recovery plan and ice after gentle walking.',
      emergencyGuidanceTriggered: false,
      dataSource: 'patient_reported',
    },
    {
      id: 'ci-m-2',
      patientId: 'pat-meera',
      recoveryDay: 2,
      timestamp: isoDaysAgo(1, 20, 45),
      language: 'en',
      answers: {
        painLevel: 3,
        hasFever: false,
        temperatureC: 36.8,
        hasSwelling: true,
        woundRedness: false,
        unusualDischargeOrBleeding: false,
        appetite: 'good',
        sleepQuality: 'good',
        difficultyBreathing: false,
        chestPain: false,
        faintingOrConfusion: false,
        takingMedicines: true,
        freeTextNotes: 'Slept comfortably and walked 10 minutes with walker.',
      },
      riskClassification: 'GREEN',
      riskReasons: ['Pain decreasing steadily with normal temperature'],
      recommendedAction: 'Continue verified recovery plan.',
      emergencyGuidanceTriggered: false,
      dataSource: 'patient_reported',
    },
    {
      id: 'ci-m-3',
      patientId: 'pat-meera',
      recoveryDay: 3,
      timestamp: hoursAgoIso(6),
      language: 'en',
      answers: {
        painLevel: 2,
        hasFever: false,
        temperatureC: 36.6,
        hasSwelling: false,
        woundRedness: false,
        unusualDischargeOrBleeding: false,
        appetite: 'good',
        sleepQuality: 'good',
        difficultyBreathing: false,
        chestPain: false,
        faintingOrConfusion: false,
        takingMedicines: true,
        freeTextNotes: 'Feeling steady and confident today.',
      },
      riskClassification: 'GREEN',
      riskReasons: ['No concerning warning signs reported during this check-in'],
      recommendedAction: 'Continue your verified daily recovery plan.',
      emergencyGuidanceTriggered: false,
      dataSource: 'patient_reported',
    },
    // Arjun trend: escalating pain (3 -> 5 -> 7) and fever (36.8 -> 37.9 -> 38.6)
    {
      id: 'ci-a-1',
      patientId: 'pat-arjun',
      recoveryDay: 2,
      timestamp: isoDaysAgo(2, 20, 0),
      language: 'te',
      answers: {
        painLevel: 3,
        hasFever: false,
        temperatureC: 36.8,
        hasSwelling: false,
        woundRedness: false,
        unusualDischargeOrBleeding: false,
        appetite: 'fair',
        sleepQuality: 'fair',
        difficultyBreathing: false,
        chestPain: false,
        faintingOrConfusion: false,
        takingMedicines: true,
        freeTextNotes: 'Comfortable after light dinner.',
      },
      riskClassification: 'GREEN',
      riskReasons: ['Normal early recovery'],
      recommendedAction: 'Continue prescribed care.',
      emergencyGuidanceTriggered: false,
      dataSource: 'patient_reported',
    },
    {
      id: 'ci-a-2',
      patientId: 'pat-arjun',
      recoveryDay: 3,
      timestamp: isoDaysAgo(1, 20, 15),
      language: 'te',
      answers: {
        painLevel: 5,
        hasFever: true,
        temperatureC: 37.9,
        hasSwelling: true,
        woundRedness: true,
        unusualDischargeOrBleeding: false,
        appetite: 'fair',
        sleepQuality: 'poor',
        difficultyBreathing: false,
        chestPain: false,
        faintingOrConfusion: false,
        takingMedicines: true,
        freeTextNotes: 'Warmth around lower abdominal incision.',
      },
      riskClassification: 'YELLOW',
      riskReasons: [
        'Low-grade or rising fever (37.9°C)',
        'Combined wound redness and swelling require clinician review',
      ],
      recommendedAction: 'Review with care team today.',
      emergencyGuidanceTriggered: false,
      dataSource: 'patient_reported',
    },
    {
      id: 'ci-a-3',
      patientId: 'pat-arjun',
      recoveryDay: 4,
      timestamp: hoursAgoIso(3),
      language: 'te',
      answers: {
        painLevel: 7,
        hasFever: true,
        temperatureC: 38.6,
        hasSwelling: true,
        woundRedness: true,
        unusualDischargeOrBleeding: true,
        appetite: 'poor',
        sleepQuality: 'poor',
        difficultyBreathing: false,
        chestPain: false,
        faintingOrConfusion: false,
        takingMedicines: true,
        freeTextNotes: 'Pain got sharper overnight and small yellow discharge noticed on gauze.',
      },
      riskClassification: 'RED',
      riskReasons: [
        'High fever recorded (38.6°C / >= 38.5°C)',
        'Rapidly increasing pain (5/10 to 7/10)',
        'Combined wound redness and swelling require clinician review',
        'Unusual wound discharge or bleeding reported',
      ],
      aiSummary:
        'Demo patient report shows rising pain over 3 days (3→5→7/10), fever climbing to 38.6°C, redness, and discharge. Immediate physician evaluation is advised (not a diagnosis).',
      recommendedAction:
        'Urgent care team review required. Contact Dr. Priya Sharma or urgent surgical clinic today.',
      emergencyGuidanceTriggered: false,
      dataSource: 'patient_reported',
    },
    // Ravi trend: last check-in 44 hours ago
    {
      id: 'ci-r-1',
      patientId: 'pat-ravi',
      recoveryDay: 2,
      timestamp: isoDaysAgo(3, 19, 0),
      language: 'hi',
      answers: {
        painLevel: 4,
        hasFever: false,
        temperatureC: 36.9,
        hasSwelling: false,
        woundRedness: false,
        unusualDischargeOrBleeding: false,
        appetite: 'fair',
        sleepQuality: 'fair',
        difficultyBreathing: false,
        chestPain: false,
        faintingOrConfusion: false,
        takingMedicines: true,
        freeTextNotes: 'Mild tiredness after morning meal.',
      },
      riskClassification: 'GREEN',
      riskReasons: ['No concerning warning signs reported'],
      recommendedAction: 'Continue interim verified plan.',
      emergencyGuidanceTriggered: false,
      dataSource: 'patient_reported',
    },
    {
      id: 'ci-r-2',
      patientId: 'pat-ravi',
      recoveryDay: 3,
      timestamp: hoursAgoIso(44),
      language: 'hi',
      answers: {
        painLevel: 3,
        hasFever: false,
        temperatureC: 36.7,
        hasSwelling: false,
        woundRedness: false,
        unusualDischargeOrBleeding: false,
        appetite: 'fair',
        sleepQuality: 'fair',
        difficultyBreathing: false,
        chestPain: false,
        faintingOrConfusion: false,
        takingMedicines: true,
        freeTextNotes: 'Resting at home. Daughter helping sort pills.',
      },
      riskClassification: 'GREEN',
      riskReasons: ['No concerning warning signs reported'],
      recommendedAction: 'Continue interim verified plan.',
      emergencyGuidanceTriggered: false,
      dataSource: 'patient_reported',
    },
  ];

  const symptoms: SymptomRecord[] = [
    {
      id: 'sym-a-1',
      patientId: 'pat-arjun',
      checkInId: 'ci-a-3',
      symptomName: 'High fever (38.6°C)',
      severity: 'severe',
      reportedAt: hoursAgoIso(3),
      source: 'patient_reported',
    },
    {
      id: 'sym-a-2',
      patientId: 'pat-arjun',
      checkInId: 'ci-a-3',
      symptomName: 'Escalating abdominal pain (7/10)',
      severity: 'severe',
      reportedAt: hoursAgoIso(3),
      source: 'patient_reported',
    },
    {
      id: 'sym-a-3',
      patientId: 'pat-arjun',
      checkInId: 'ci-a-3',
      symptomName: 'Wound redness & discharge',
      severity: 'moderate',
      reportedAt: hoursAgoIso(3),
      source: 'patient_reported',
    },
  ];

  const alerts: AlertItem[] = [
    {
      id: 'alert-arjun-red',
      patientId: 'pat-arjun',
      patientCode: 'PT-1002',
      patientName: 'Arjun Rao',
      surgeryType: 'Laparoscopic Appendectomy',
      reportedSymptoms: [
        'High fever (38.6°C)',
        'Escalating pain (5→7/10)',
        'Wound redness & swelling',
        'Unusual yellow discharge',
      ],
      riskCategory: 'RED',
      reason:
        'Demo Alert: High fever >= 38.5°C combined with rapidly increasing abdominal pain and wound discharge on Day 4.',
      recommendedNextAction:
        'Contact patient immediately to assess incision and arrange urgent clinical review.',
      status: 'new',
      alertType: 'symptom',
      createdAt: hoursAgoIso(3),
      updatedAt: hoursAgoIso(3),
      isDemo: true,
    },
    {
      id: 'alert-ravi-nonresp',
      patientId: 'pat-ravi',
      patientCode: 'PT-1003',
      patientName: 'Ravi Verma',
      surgeryType: 'Coronary Artery Bypass Graft (CABG)',
      reportedSymptoms: ['No check-in response for 44 hours'],
      riskCategory: 'YELLOW',
      reason:
        'Unconfirmed patient status: Scheduled check-in missed after 2 friendly reminders. Silence does not confirm an emergency.',
      recommendedNextAction:
        'Initiate a care-team follow-up call to Ravi Verma or emergency contact Sunita Verma.',
      status: 'new',
      alertType: 'non_response',
      createdAt: hoursAgoIso(4),
      updatedAt: hoursAgoIso(4),
      isDemo: true,
    },
    {
      id: 'alert-ravi-conflict',
      patientId: 'pat-ravi',
      patientCode: 'PT-1003',
      patientName: 'Ravi Verma',
      surgeryType: 'Coronary Artery Bypass Graft (CABG)',
      reportedSymptoms: ['Conflicting multi-condition instructions pending review'],
      riskCategory: 'YELLOW',
      reason:
        'Four conflicting instructions detected across CABG, Diabetes, Hypertension, and Pain Clinic documents.',
      recommendedNextAction:
        'Review the Clinical Instruction Conflicts tab before activating the complete recovery plan.',
      status: 'acknowledged',
      alertType: 'conflict',
      createdAt: isoDaysAgo(4, 14, 0),
      updatedAt: isoDaysAgo(3, 10, 0),
      isDemo: true,
    },
  ];

  const clinicalConflicts: ClinicalConflict[] = [
    {
      id: 'conf-ravi-1',
      patientId: 'pat-ravi',
      patientName: 'Ravi Verma',
      conditions: ['Coronary Artery Bypass', 'Pain Clinic Note'],
      category: 'medication',
      title: 'Ibuprofen listed alongside Aspirin 75 mg with unclear dosage',
      description:
        'Pain clinic note mentions Ibuprofen with missing dosage while cardiac discharge prescribes Aspirin 75 mg daily. Combining NSAIDs with antiplatelet therapy requires explicit physician review.',
      conflictingSources: ['cardiac_bypass_summary_demo.txt', 'diabetes_pain_note_demo.txt'],
      clarificationRequest:
        'Confirm safe alternative analgesic and remove or clarify the Ibuprofen entry before activating.',
      severity: 'high',
      status: 'open',
      blocksPlanActivation: true,
      createdAt: isoDaysAgo(4, 11, 0),
    },
    {
      id: 'conf-ravi-2',
      patientId: 'pat-ravi',
      patientName: 'Ravi Verma',
      conditions: ['Type 2 Diabetes', 'Post-Surgery Nutrition'],
      category: 'diet',
      title: 'Sweet fruit juice recommended despite Type 2 Diabetes',
      description:
        'Secondary note advises sweet fruit juice for energy when appetite is low, contradicting glycemic-controlled low-sugar diabetic meal guidance.',
      conflictingSources: ['diabetes_pain_note_demo.txt', 'Diabetes Care Plan'],
      clarificationRequest:
        'Specify diabetic-safe liquid energy options for low-appetite days.',
      severity: 'moderate',
      status: 'open',
      blocksPlanActivation: true,
      createdAt: isoDaysAgo(4, 11, 5),
    },
    {
      id: 'conf-ravi-3',
      patientId: 'pat-ravi',
      patientName: 'Ravi Verma',
      conditions: ['Hypertension', 'CABG Discharge Summary'],
      category: 'diet',
      title: 'Salted electrolyte broth vs low-sodium hypertension diet',
      description:
        'Cardiac summary notes salted broth if dizzy, conflicting with strict low-sodium blood pressure management.',
      conflictingSources: ['cardiac_bypass_summary_demo.txt', 'Hypertension Care Plan'],
      clarificationRequest:
        'Define approved sodium ceiling and low-sodium dizziness protocol.',
      severity: 'moderate',
      status: 'clarification_sent',
      blocksPlanActivation: true,
      createdAt: isoDaysAgo(4, 11, 10),
    },
    {
      id: 'conf-ravi-4',
      patientId: 'pat-ravi',
      patientName: 'Ravi Verma',
      conditions: ['CABG Discharge Summary', 'Pain Clinic Note'],
      category: 'activity',
      title: 'Strict bed rest vs 15-minute hallway walks',
      description:
        'Pain clinic note states strict bed rest for week 1 while CABG discharge encourages two 15-minute hallway walks daily.',
      conflictingSources: ['cardiac_bypass_summary_demo.txt', 'diabetes_pain_note_demo.txt'],
      clarificationRequest:
        'Confirm exact daily walking allowance for Ravi Verma.',
      severity: 'high',
      status: 'open',
      blocksPlanActivation: true,
      createdAt: isoDaysAgo(4, 11, 15),
    },
  ];

  const appointments: AppointmentItem[] = [
    {
      id: 'appt-meera-1',
      patientId: 'pat-meera',
      doctorId: 'doc-sharma',
      doctorName: 'Dr. Priya Sharma',
      title: 'Day 7 Knee Wound & Mobility Review',
      date: dateOffset(4),
      time: '10:30',
      location: 'Orthopaedic Wing · Room 204',
      type: 'wound_check',
      status: 'upcoming',
      notes: 'Bring discharge booklet and current medication strip list.',
    },
    {
      id: 'appt-meera-2',
      patientId: 'pat-meera',
      doctorId: 'doc-sharma',
      doctorName: 'Dr. Priya Sharma',
      title: 'Supervised Physiotherapy Session',
      date: dateOffset(6),
      time: '14:00',
      location: 'Rehabilitation Center · Floor 1',
      type: 'physio',
      status: 'upcoming',
    },
    {
      id: 'appt-arjun-1',
      patientId: 'pat-arjun',
      doctorId: 'doc-sharma',
      doctorName: 'Dr. Priya Sharma',
      title: 'Priority Port-Site Assessment',
      date: dateOffset(0),
      time: '15:00',
      location: 'Surgical Outpatient · Room 108',
      type: 'wound_check',
      status: 'upcoming',
      notes: 'Scheduled following demo fever & pain check-in.',
    },
    {
      id: 'appt-ravi-1',
      patientId: 'pat-ravi',
      doctorId: 'doc-sharma',
      doctorName: 'Dr. Priya Sharma',
      title: 'Cardiac Care Teleconsult',
      date: dateOffset(1),
      time: '11:00',
      location: 'Secure Video Follow-Up',
      type: 'teleconsult',
      status: 'upcoming',
      notes: 'Includes review of conflicting instructions with daughter Sunita.',
    },
  ];

  const doctorNotes: DoctorNote[] = [
    {
      id: 'note-meera-1',
      patientId: 'pat-meera',
      doctorId: 'doc-sharma',
      doctorName: 'Dr. Priya Sharma',
      content: 'Wound edges clean at discharge. Steadily lowering pain scores on Day 3 check-in.',
      observationType: 'clinician_confirmed',
      createdAt: isoDaysAgo(2, 16, 15),
    },
    {
      id: 'note-arjun-1',
      patientId: 'pat-arjun',
      doctorId: 'doc-sharma',
      doctorName: 'Dr. Priya Sharma',
      content: 'Reviewed Day 3 low-grade fever note. Advise in-person wound inspection if fever rises.',
      observationType: 'care_instruction',
      createdAt: isoDaysAgo(1, 21, 0),
    },
  ];

  const notifications: NotificationItem[] = [
    {
      id: 'notif-1',
      recipientUserId: 'user-doctor-sharma',
      patientId: 'pat-arjun',
      channel: 'in_app',
      title: 'Urgent demo alert: Arjun Rao',
      message: 'Reported fever 38.6°C, rising pain (7/10), and yellow wound discharge.',
      severity: 'urgent',
      read: false,
      deliveryStatus: 'delivered',
      createdAt: hoursAgoIso(3),
    },
    {
      id: 'notif-2',
      recipientUserId: 'user-doctor-sharma',
      patientId: 'pat-ravi',
      channel: 'in_app',
      title: 'Non-response follow-up: Ravi Verma',
      message: '44 hours since last successful check-in (unconfirmed status). Two reminders sent.',
      severity: 'warning',
      read: false,
      deliveryStatus: 'delivered',
      createdAt: hoursAgoIso(4),
    },
    {
      id: 'notif-3',
      recipientUserId: 'user-patient-meera',
      patientId: 'pat-meera',
      channel: 'in_app',
      title: 'Evening reminder ready',
      message: 'Paracetamol 650 mg scheduled at 8:00 PM after dinner.',
      severity: 'info',
      read: false,
      deliveryStatus: 'delivered',
      createdAt: hoursAgoIso(2),
    },
    {
      id: 'notif-4',
      recipientUserId: 'user-patient-ravi',
      patientId: 'pat-ravi',
      channel: 'sms',
      title: 'Friendly check-in reminder #2',
      message: 'We noticed we missed your check-in. Please tap Daily Check-in when you feel ready.',
      severity: 'warning',
      read: false,
      deliveryStatus: process.env.SMS_PROVIDER_WEBHOOK_URL
        ? 'delivered'
        : 'queued_external_not_configured',
      createdAt: hoursAgoIso(12),
    },
  ];

  const auditLogs: AuditLog[] = [
    {
      id: 'aud-1',
      actorUserId: 'user-doctor-sharma',
      actorName: 'Dr. Priya Sharma',
      actorRole: 'doctor',
      action: 'PLAN_VERIFIED',
      targetType: 'RecoveryPlan',
      targetId: 'plan-meera',
      details: 'Verified post-knee replacement recovery plan for Meera Nair (Demo).',
      timestamp: isoDaysAgo(2, 16, 0),
    },
    {
      id: 'aud-2',
      actorUserId: 'user-patient-arjun',
      actorName: 'Arjun Rao',
      actorRole: 'patient',
      action: 'CHECKIN_ALERT_TRIGGERED',
      targetType: 'Alert',
      targetId: 'alert-arjun-red',
      details: 'Deterministic triage raised RED alert for fever 38.6°C and pain 7/10 (Demo).',
      timestamp: hoursAgoIso(3),
    },
    {
      id: 'aud-3',
      actorUserId: 'user-admin-demo',
      actorName: 'Kiran Desai',
      actorRole: 'admin',
      action: 'NON_RESPONSE_ESCALATION',
      targetType: 'Patient',
      targetId: 'pat-ravi',
      details: 'Escalated unconfirmed check-in status for Ravi Verma after 44 hours (Demo).',
      timestamp: hoursAgoIso(4),
    },
  ];

  return {
    users,
    authRecords: [],
    patients,
    doctors,
    surgeries,
    conditions,
    documents,
    recoveryPlans,
    medications,
    dailyTasks,
    dailyCheckIns,
    symptoms,
    alerts,
    notifications,
    appointments,
    doctorNotes,
    clinicalConflicts,
    recoveryReports: [],
    auditLogs,
    settings: {
      demoMode: process.env.DEMO_MODE !== 'false',
      nonResponseFirstReminderMinutes: 26 * 60,
      nonResponseSecondReminderMinutes: 32 * 60,
      nonResponseEscalationMinutes: 40 * 60,
      emailProviderConfigured: Boolean(process.env.EMAIL_PROVIDER_WEBHOOK_URL),
      smsProviderConfigured: Boolean(process.env.SMS_PROVIDER_WEBHOOK_URL),
      emergencyPhoneLabel: '108 / 112 (India) or local emergency number',
    },
  };
}

let dbCache: CareDatabase | null = null;

export function getDb(): CareDatabase {
  if (dbCache) return dbCache;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      dbCache = JSON.parse(raw) as CareDatabase;
      // Refresh runtime env flags
      dbCache.settings.demoMode = process.env.DEMO_MODE !== 'false';
      dbCache.settings.emailProviderConfigured = Boolean(process.env.EMAIL_PROVIDER_WEBHOOK_URL);
      dbCache.settings.smsProviderConfigured = Boolean(process.env.SMS_PROVIDER_WEBHOOK_URL);
      return dbCache;
    }
  } catch {
    // Fall back to fresh seed if corrupted
  }
  dbCache = createSeedDatabase();
  saveDb();
  return dbCache;
}

export function saveDb(): void {
  if (!dbCache) return;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(dbCache, null, 2), 'utf8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch {
    // In read-only environments, keep changes in memory safely
  }
}

export function appendAudit(
  actor: Pick<User, 'id' | 'name' | 'role'>,
  action: string,
  targetType: string,
  targetId: string,
  details: string
): void {
  const db = getDb();
  db.auditLogs.unshift({
    id: `aud-${crypto.randomUUID().slice(0, 8)}`,
    actorUserId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action,
    targetType,
    targetId,
    details,
    timestamp: new Date().toISOString(),
  });
  if (db.auditLogs.length > 250) {
    db.auditLogs.length = 250;
  }
  saveDb();
}

export function buildPatientFullBundle(patientId: string): PatientFullBundle | null {
  const db = getDb();
  const patient = db.patients.find((p) => p.id === patientId);
  if (!patient) return null;

  const surgery = db.surgeries.find((s) => s.patientId === patientId) ?? null;
  const conditions = db.conditions.filter((c) => c.patientId === patientId);
  const doctor = db.doctors.find((d) => d.id === patient.assignedDoctorId) ?? null;
  const patientPlans = db.recoveryPlans
    .filter((p) => p.patientId === patientId)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  const activePlan =
    patientPlans.find((p) => p.status === 'verified') ??
    patientPlans.find((p) => p.status === 'conflict_hold') ??
    null;
  const pendingPlans = patientPlans.filter(
    (p) => p.status === 'pending_review' || p.status === 'conflict_hold' || p.status === 'draft'
  );

  const documents = db.documents
    .filter((d) => d.patientId === patientId)
    .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
  const medications = db.medications.filter((m) => m.patientId === patientId);
  const tasks = db.dailyTasks
    .filter((t) => t.patientId === patientId)
    .sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime));
  const checkIns = db.dailyCheckIns
    .filter((c) => c.patientId === patientId)
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  const symptoms = db.symptoms
    .filter((s) => s.patientId === patientId)
    .sort((a, b) => new Date(b.reportedAt).getTime() - new Date(a.reportedAt).getTime());
  const alerts = db.alerts
    .filter((a) => a.patientId === patientId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const appointments = db.appointments
    .filter((a) => a.patientId === patientId)
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const notes = db.doctorNotes
    .filter((n) => n.patientId === patientId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const conflicts = db.clinicalConflicts
    .filter((c) => c.patientId === patientId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const notifications = db.notifications
    .filter((n) => n.recipientUserId === patient.userId || n.patientId === patientId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const nowIso = new Date().toISOString();
  const recoveryDay = surgery ? calculateRecoveryDay(surgery.surgeryDate, nowIso) : 1;
  const nonResponse = detectNonResponseStatus({
    lastSuccessfulCheckInAt: patient.lastSuccessfulCheckInAt,
    nowIso,
    firstReminderHours: db.settings.nonResponseFirstReminderMinutes / 60,
    secondReminderHours: db.settings.nonResponseSecondReminderMinutes / 60,
    escalationHours: db.settings.nonResponseEscalationMinutes / 60,
  });

  const adherence = calculateAdherenceAndProgress({
    tasks,
    checkIns,
    recoveryDay,
    recoveryDurationDays: surgery?.recoveryDurationDays ?? 14,
  });

  return {
    patient,
    surgery,
    conditions,
    doctor,
    activePlan,
    pendingPlans,
    documents,
    medications,
    tasks,
    checkIns,
    symptoms,
    alerts,
    appointments,
    notes,
    conflicts,
    notifications,
    nonResponse,
    metrics: {
      recoveryDay,
      ...adherence,
    },
  };
}
