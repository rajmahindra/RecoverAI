import 'dotenv/config';
import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import multer from 'multer';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  appendAudit,
  buildPatientFullBundle,
  getDb,
  hashPassword,
  saveDb,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from './server/store';
import {
  extractDischargeInstructions,
  generateCheckInExplanation,
  generateCheckInFollowUpPrompt,
  runRecoveryAssistant,
  translateInstructions,
} from './server/gemini';
import {
  buildDailyScheduleFromExtraction,
  classifySymptomRisk,
  detectClinicalConflicts,
  hasImmediateEmergencyRedFlags,
} from './src/utils/clinicalRules';
import type {
  AlertStatus,
  DailyCheckIn,
  SupportedLanguage,
  SymptomAnswers,
  User,
  UserRole,
} from './src/types/clinical';

declare global {
  namespace Express {
    interface Request {
      currentUser?: User;
    }
  }
}

const PORT = 3000;
const app = express();
app.use(express.json({ limit: '2mb' }));

// Security headers & origin-scoped CORS suitable for AI Studio iframe preview
function isAllowedOrigin(origin: string, reqHost?: string): boolean {
  try {
    const parsed = new URL(origin);
    if (reqHost && parsed.host === reqHost) return true;
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') return true;
    if (parsed.hostname.endsWith('.run.app')) return true;
    const configuredAppUrl = process.env.APP_URL?.trim();
    if (configuredAppUrl && configuredAppUrl !== 'MY_APP_URL') {
      const appOrigin = new URL(configuredAppUrl).origin;
      if (parsed.origin === appOrigin) return true;
    }
    return false;
  } catch {
    return false;
  }
}

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  const origin = req.headers.origin;
  if (origin && isAllowedOrigin(origin, req.headers.host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

const ALLOWED_UPLOAD_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'text/plain',
]);

const EXT_TO_MIME: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
};

function resolveUploadMimeType(file: Express.Multer.File): string | null {
  const mime = (file.mimetype || '').toLowerCase().trim();
  if (mime === 'image/jpg') return 'image/jpeg';
  if (mime.startsWith('text/')) return 'text/plain';
  if (ALLOWED_UPLOAD_MIMES.has(mime)) return mime;
  const ext = path.extname(file.originalname || '').toLowerCase();
  return EXT_TO_MIME[ext] ?? null;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (resolveUploadMimeType(file)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Upload a PDF, PNG, JPEG, WebP, or TXT file.'));
    }
  },
});

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  const payload = verifySessionToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === payload.userId && u.active);
  if (!user) {
    res.status(401).json({ error: 'Account not found or inactive.' });
    return;
  }
  req.currentUser = user;
  next();
}

function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.currentUser || !roles.includes(req.currentUser.role)) {
      res.status(403).json({ error: 'You do not have permission for this action.' });
      return;
    }
    next();
  };
}

function canAccessPatient(user: User, patientId: string): boolean {
  const db = getDb();
  if (user.role === 'admin') return true;
  const patient = db.patients.find((p) => p.id === patientId);
  if (!patient) return false;
  if (user.role === 'patient') {
    return patient.userId === user.id;
  }
  if (user.role === 'doctor') {
    const docProfile = db.doctors.find((d) => d.userId === user.id);
    return Boolean(docProfile && patient.assignedDoctorId === docProfile.id);
  }
  return false;
}

function errorStatus(err: unknown): number {
  if (err && typeof err === 'object' && 'statusCode' in err) {
    const code = Number((err as { statusCode?: number }).statusCode);
    if (code >= 400 && code < 600) return code;
  }
  return 500;
}

// ---------- Health & Public Metadata ----------
app.get('/api/health', (_req, res) => {
  const db = getDb();
  res.json({
    ok: true,
    demoMode: db.settings.demoMode,
    geminiConfigured: Boolean(
      process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY.trim() !== '' &&
        process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    ),
  });
});

app.get('/api/auth/demo-accounts', (_req, res) => {
  const db = getDb();
  if (!db.settings.demoMode) {
    res.json({ demoMode: false, accounts: [] });
    return;
  }
  const accounts = db.users
    .filter((u) => u.isDemo && u.active)
    .map((u) => {
      const patient = db.patients.find((p) => p.userId === u.id);
      const surgery = patient ? db.surgeries.find((s) => s.patientId === patient.id) : undefined;
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        avatarUrl: u.avatarUrl,
        preferredLanguage: u.preferredLanguage,
        patientId: patient?.id,
        subtitle:
          u.role === 'doctor'
            ? 'Assigned Physician · 3 Patients'
            : u.role === 'admin'
              ? 'Operations & Audit Admin'
              : `${
                patient?.id === 'pat-ravi'
                  ? 'CABG'
                  : surgery?.surgeryType ?? 'Patient'
              } · ${
                patient?.id === 'pat-meera'
                  ? 'Recovering normally'
                  : patient?.id === 'pat-arjun'
                    ? 'Increasing pain & fever'
                    : 'Conflicts & missed check-in'
              }`,
        riskLevel: patient?.currentRiskLevel,
      };
    });
  res.json({ demoMode: true, accounts });
});

// ---------- Authentication ----------
app.post('/api/auth/demo-login', (req, res) => {
  const db = getDb();
  if (!db.settings.demoMode) {
    res.status(403).json({ error: 'Demo mode is disabled on this server.' });
    return;
  }
  const schema = z.object({ userId: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid demo userId required.' });
    return;
  }
  const user = db.users.find((u) => u.id === parsed.data.userId && u.isDemo && u.active);
  if (!user) {
    res.status(404).json({ error: 'Demo account not found.' });
    return;
  }
  const token = signSessionToken(user);
  const patient = db.patients.find((p) => p.userId === user.id) ?? null;
  const doctor = db.doctors.find((d) => d.userId === user.id) ?? null;
  appendAudit(user, 'DEMO_SIGN_IN', 'User', user.id, `Signed in to fictional demo account (${user.role}).`);
  res.json({ token, user, patientId: patient?.id ?? null, doctorId: doctor?.id ?? null });
});

app.post('/api/auth/register', (req, res) => {
  const schema = z.object({
    name: z.string().min(2).max(100),
    email: z.string().email().max(150),
    password: z.string().min(8).max(128),
    phone: z.string().max(30).optional(),
    surgeryType: z.string().min(2).max(120),
    surgeryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    preferredLanguage: z.enum(['en', 'te', 'hi', 'ta', 'kn']).default('en'),
    consentAccepted: z.literal(true),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all required registration fields and accept care consent.' });
    return;
  }
  const db = getDb();
  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  if (db.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }
  const userId = `user-${crypto.randomUUID().slice(0, 8)}`;
  const patientId = `pat-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();
  const { salt, hash } = hashPassword(parsed.data.password);

  const newUser: User = {
    id: userId,
    email: normalizedEmail,
    name: parsed.data.name.trim(),
    role: 'patient',
    preferredLanguage: parsed.data.preferredLanguage,
    phone: parsed.data.phone?.trim() || '',
    isDemo: false,
    active: true,
    consentAcceptedAt: nowIso,
    createdAt: nowIso,
  };
  const assignedDoctorId = db.doctors[0]?.id ?? 'doc-sharma';
  const patientCode = `PT-${1001 + db.patients.length}`;

  db.users.push(newUser);
  db.authRecords.push({ userId, passwordSalt: salt, passwordHash: hash });
  db.patients.push({
    id: patientId,
    userId,
    patientCode,
    name: newUser.name,
    age: 45,
    gender: 'Other',
    phone: newUser.phone || '',
    emergencyContactName: 'Not added yet',
    emergencyContactPhone: '',
    assignedDoctorId,
    preferredLanguage: newUser.preferredLanguage,
    isDemo: false,
    currentRiskLevel: 'GREEN',
    checkInReminderTime: '21:00',
    reminderIntervalMinutes: 60,
    notificationPrefs: { inApp: true, email: true, sms: false },
    missedCheckInCount: 0,
    consentAcceptedAt: nowIso,
  });
  db.surgeries.push({
    id: `surg-${crypto.randomUUID().slice(0, 8)}`,
    patientId,
    surgeryType: parsed.data.surgeryType.trim(),
    surgeryDate: parsed.data.surgeryDate,
    hospitalName: 'Discharging Hospital',
    surgeonName: db.doctors[0]?.name ?? 'Assigned Physician',
    recoveryDurationDays: 14,
    warningSignProtocol: [
      'Chest pain or severe difficulty breathing (emergency)',
      'Uncontrolled bleeding or fainting (emergency)',
      'High fever >= 38.5°C',
      'Increasing pain, spreading redness, or pus discharge',
    ],
  });
  db.dailyTasks.push({
    id: `task-${crypto.randomUUID().slice(0, 8)}`,
    patientId,
    planId: 'onboarding',
    recoveryDay: 1,
    scheduledDate: nowIso.slice(0, 10),
    scheduledTime: '21:00',
    category: 'check_in',
    title: 'Complete your first daily check-in',
    description: 'Upload your discharge summary for doctor verification and share how you feel today.',
    status: 'pending',
  });

  saveDb();
  appendAudit(newUser, 'PATIENT_REGISTERED', 'Patient', patientId, 'Registered new patient account with privacy consent.');
  const token = signSessionToken(newUser);
  res.status(201).json({ token, user: newUser, patientId, doctorId: null });
});

app.post('/api/auth/login', (req, res) => {
  const schema = z.object({
    email: z.string().email(),
    password: z.string().min(1),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }
  const db = getDb();
  const email = parsed.data.email.trim().toLowerCase();
  const user = db.users.find((u) => u.email.toLowerCase() === email && u.active);
  if (!user) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const authRecord = db.authRecords.find((r) => r.userId === user.id);
  if (!authRecord || !verifyPassword(parsed.data.password, authRecord.passwordSalt, authRecord.passwordHash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  const token = signSessionToken(user);
  const patient = db.patients.find((p) => p.userId === user.id) ?? null;
  const doctor = db.doctors.find((d) => d.userId === user.id) ?? null;
  appendAudit(user, 'SIGN_IN', 'User', user.id, 'Authenticated via email/password.');
  res.json({ token, user, patientId: patient?.id ?? null, doctorId: doctor?.id ?? null });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const db = getDb();
  const user = req.currentUser!;
  const patient = db.patients.find((p) => p.userId === user.id) ?? null;
  const doctor = db.doctors.find((d) => d.userId === user.id) ?? null;
  res.json({ user, patientId: patient?.id ?? null, doctorId: doctor?.id ?? null });
});

// ---------- Patient Bundle & Self Profile ----------
app.get('/api/patients/:patientId/bundle', requireAuth, (req, res) => {
  const { patientId } = req.params;
  if (!canAccessPatient(req.currentUser!, patientId)) {
    res.status(403).json({ error: 'Access denied for this patient record.' });
    return;
  }
  const bundle = buildPatientFullBundle(patientId);
  if (!bundle) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }
  res.json(bundle);
});

app.patch('/api/patients/:patientId/preferences', requireAuth, (req, res) => {
  const { patientId } = req.params;
  if (!canAccessPatient(req.currentUser!, patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const schema = z.object({
    preferredLanguage: z.enum(['en', 'te', 'hi', 'ta', 'kn']).optional(),
    checkInReminderTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    notificationPrefs: z
      .object({ inApp: z.boolean(), email: z.boolean(), sms: z.boolean() })
      .optional(),
    emergencyContactName: z.string().max(100).optional(),
    emergencyContactPhone: z.string().max(30).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid preference values.' });
    return;
  }
  const db = getDb();
  const patient = db.patients.find((p) => p.id === patientId);
  if (!patient) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }
  if (parsed.data.preferredLanguage) {
    patient.preferredLanguage = parsed.data.preferredLanguage;
    const owner = db.users.find((u) => u.id === patient.userId);
    if (owner) owner.preferredLanguage = parsed.data.preferredLanguage;
  }
  if (parsed.data.checkInReminderTime) patient.checkInReminderTime = parsed.data.checkInReminderTime;
  if (parsed.data.notificationPrefs) patient.notificationPrefs = parsed.data.notificationPrefs;
  if (parsed.data.emergencyContactName !== undefined) patient.emergencyContactName = parsed.data.emergencyContactName;
  if (parsed.data.emergencyContactPhone !== undefined) patient.emergencyContactPhone = parsed.data.emergencyContactPhone;

  saveDb();
  appendAudit(req.currentUser!, 'PREFERENCES_UPDATED', 'Patient', patientId, 'Updated patient language/reminder preferences.');
  res.json({ patient });
});

// ---------- Tasks & Reminders ----------
app.patch('/api/tasks/:taskId', requireAuth, (req, res) => {
  const schema = z.object({
    status: z.enum(['pending', 'completed', 'skipped', 'missed', 'snoozed']),
    scheduledTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    snoozedMinutes: z.number().int().min(5).max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid task update.' });
    return;
  }
  const db = getDb();
  const task = db.dailyTasks.find((t) => t.id === req.params.taskId);
  if (!task) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  if (!canAccessPatient(req.currentUser!, task.patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  task.status = parsed.data.status;
  if (parsed.data.status === 'completed') {
    task.completedAt = new Date().toISOString();
    task.snoozedUntil = undefined;
  } else if (parsed.data.status === 'snoozed') {
    const mins = parsed.data.snoozedMinutes ?? 30;
    task.snoozedUntil = new Date(Date.now() + mins * 60 * 1000).toISOString();
  }
  if (parsed.data.scheduledTime) {
    task.scheduledTime = parsed.data.scheduledTime;
  }
  saveDb();
  appendAudit(
    req.currentUser!,
    'TASK_UPDATED',
    'DailyTask',
    task.id,
    `Marked "${task.title}" as ${task.status}.`
  );
  res.json({ task });
});

// ---------- AI Daily Health Check-in ----------
app.post('/api/ai/checkin-prompt', requireAuth, async (req, res) => {
  const schema = z.object({
    language: z.enum(['en', 'te', 'hi', 'ta', 'kn']),
    questionIndex: z.number().int().min(0).max(12),
    baseQuestion: z.string().min(1).max(300),
    previousAnswerSummary: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid check-in prompt payload.' });
    return;
  }
  try {
    const promptText = await generateCheckInFollowUpPrompt(parsed.data);
    res.json({ promptText });
  } catch (err) {
    res.status(errorStatus(err)).json({ error: err instanceof Error ? err.message : 'AI prompt failed.' });
  }
});

app.post('/api/patients/:patientId/check-ins', requireAuth, async (req, res) => {
  const { patientId } = req.params;
  if (!canAccessPatient(req.currentUser!, patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const schema = z.object({
    language: z.enum(['en', 'te', 'hi', 'ta', 'kn']).default('en'),
    answers: z.object({
      painLevel: z.number().int().min(0).max(10),
      hasFever: z.boolean(),
      temperatureC: z.number().min(34).max(43).optional(),
      hasSwelling: z.boolean(),
      woundRedness: z.boolean(),
      unusualDischargeOrBleeding: z.boolean(),
      appetite: z.enum(['good', 'fair', 'poor']),
      sleepQuality: z.enum(['good', 'fair', 'poor']),
      difficultyBreathing: z.boolean(),
      chestPain: z.boolean(),
      faintingOrConfusion: z.boolean(),
      takingMedicines: z.boolean(),
      freeTextNotes: z.string().max(1000).default(''),
    }),
    transcript: z
      .array(
        z.object({
          role: z.enum(['ai', 'patient']),
          text: z.string().max(1000),
          timestamp: z.string(),
        })
      )
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid check-in responses.' });
    return;
  }

  const db = getDb();
  const patient = db.patients.find((p) => p.id === patientId);
  if (!patient) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }
  const surgery = db.surgeries.find((s) => s.patientId === patientId);
  const previousCheckIns = db.dailyCheckIns.filter((c) => c.patientId === patientId);
  const nowIso = new Date().toISOString();
  const recoveryDay = surgery
    ? Math.max(1, Math.floor((Date.now() - new Date(surgery.surgeryDate).getTime()) / (24 * 3600 * 1000)) + 1)
    : 1;

  // Deterministic clinician-approved safety classification runs FIRST — never waits on AI
  const triage = classifySymptomRisk(
    parsed.data.answers as SymptomAnswers,
    previousCheckIns,
    surgery?.surgeryType ?? 'Post-surgery',
    recoveryDay
  );

  let aiPatientMessage: string | undefined;
  let aiClinicianSummary: string | undefined;
  let aiError: string | undefined;
  try {
    const explanation = await generateCheckInExplanation({
      language: parsed.data.language as SupportedLanguage,
      surgeryType: surgery?.surgeryType ?? 'Post-surgery',
      recoveryDay,
      riskLevel: triage.level,
      reasons: triage.reasons,
      patientNotes: parsed.data.answers.freeTextNotes,
    });
    aiPatientMessage = explanation.patientMessage;
    aiClinicianSummary = explanation.clinicianSummary;
  } catch (err) {
    aiError = err instanceof Error ? err.message : 'AI explanation unavailable.';
  }

  const checkInId = `ci-${crypto.randomUUID().slice(0, 8)}`;
  const checkIn: DailyCheckIn = {
    id: checkInId,
    patientId,
    recoveryDay,
    timestamp: nowIso,
    language: parsed.data.language as SupportedLanguage,
    answers: parsed.data.answers as SymptomAnswers,
    riskClassification: triage.level,
    riskReasons: triage.reasons,
    aiSummary: aiClinicianSummary,
    recommendedAction: triage.recommendedAction,
    emergencyGuidanceTriggered: triage.emergencyGuidanceTriggered,
    dataSource: 'patient_reported',
    transcript: parsed.data.transcript,
  };
  db.dailyCheckIns.push(checkIn);
  patient.lastSuccessfulCheckInAt = nowIso;
  patient.missedCheckInCount = 0;
  patient.currentRiskLevel = triage.level;
  patient.riskOverrideByDoctor = undefined;

  // Mark today's check-in task completed if present
  const todayCheckTask = db.dailyTasks.find(
    (t) => t.patientId === patientId && t.category === 'check_in' && t.status !== 'completed'
  );
  if (todayCheckTask) {
    todayCheckTask.status = 'completed';
    todayCheckTask.completedAt = nowIso;
  }

  // Extract symptom rows
  const recordedSymptoms: string[] = [];
  if (parsed.data.answers.chestPain) recordedSymptoms.push('Chest pain');
  if (parsed.data.answers.difficultyBreathing) recordedSymptoms.push('Difficulty breathing');
  if (parsed.data.answers.faintingOrConfusion) recordedSymptoms.push('Fainting or confusion');
  if (parsed.data.answers.painLevel >= 6) recordedSymptoms.push(`Pain ${parsed.data.answers.painLevel}/10`);
  if (parsed.data.answers.hasFever)
    recordedSymptoms.push(
      parsed.data.answers.temperatureC
        ? `Fever (${parsed.data.answers.temperatureC.toFixed(1)}°C)`
        : 'Fever reported'
    );
  if (parsed.data.answers.woundRedness) recordedSymptoms.push('Wound redness');
  if (parsed.data.answers.hasSwelling) recordedSymptoms.push('Swelling');
  if (parsed.data.answers.unusualDischargeOrBleeding) recordedSymptoms.push('Wound discharge/bleeding');

  for (const sym of recordedSymptoms) {
    db.symptoms.push({
      id: `sym-${crypto.randomUUID().slice(0, 8)}`,
      patientId,
      checkInId,
      symptomName: sym,
      severity: triage.level === 'RED' ? 'severe' : triage.level === 'YELLOW' ? 'moderate' : 'mild',
      reportedAt: nowIso,
      source: 'patient_reported',
    });
  }

  // Create alert automatically for YELLOW / RED
  let createdAlert = null;
  if (triage.level === 'YELLOW' || triage.level === 'RED') {
    const alertId = `alert-${crypto.randomUUID().slice(0, 8)}`;
    createdAlert = {
      id: alertId,
      patientId,
      patientCode: patient.patientCode,
      patientName: patient.name,
      surgeryType: surgery?.surgeryType ?? 'Post-surgery',
      reportedSymptoms: recordedSymptoms.length > 0 ? recordedSymptoms : triage.reasons,
      riskCategory: triage.level,
      reason: triage.reasons.join(' • '),
      recommendedNextAction: triage.recommendedAction,
      status: 'new' as AlertStatus,
      alertType: 'symptom' as const,
      createdAt: nowIso,
      updatedAt: nowIso,
      isDemo: patient.isDemo,
    };
    db.alerts.unshift(createdAlert);

    const doctor = db.doctors.find((d) => d.id === patient.assignedDoctorId);
    if (doctor) {
      db.notifications.unshift({
        id: `notif-${crypto.randomUUID().slice(0, 8)}`,
        recipientUserId: doctor.userId,
        patientId,
        channel: 'in_app',
        title: `${triage.level} alert: ${patient.name}`,
        message: triage.reasons[0] ?? 'Concerning symptoms reported.',
        severity: triage.level === 'RED' ? 'urgent' : 'warning',
        read: false,
        deliveryStatus: 'delivered',
        createdAt: nowIso,
      });
    }
  }

  saveDb();
  appendAudit(
    req.currentUser!,
    'CHECKIN_SUBMITTED',
    'DailyCheckIn',
    checkInId,
    `Completed check-in (${parsed.data.language}) -> ${triage.level}.`
  );

  res.status(201).json({
    checkIn,
    triage,
    aiPatientMessage,
    aiError,
    createdAlert,
  });
});

// ---------- AI Discharge Instruction Converter ----------
app.post(
  '/api/patients/:patientId/discharge/extract',
  requireAuth,
  upload.single('document'),
  async (req, res) => {
    const { patientId } = req.params;
    if (!canAccessPatient(req.currentUser!, patientId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';
    const conditionLabel =
      typeof req.body?.conditionLabel === 'string' ? req.body.conditionLabel.trim() : '';
    const file = req.file;

    if (!rawText && !file) {
      res.status(400).json({ error: 'Paste discharge text or upload a PDF, image, or text document.' });
      return;
    }

    const db = getDb();
    const patient = db.patients.find((p) => p.id === patientId);
    if (!patient) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }
    const surgery = db.surgeries.find((s) => s.patientId === patientId);
    const existingConditions = db.conditions
      .filter((c) => c.patientId === patientId)
      .map((c) => c.conditionName);

    let textPayload = rawText;
    let fileBase64: string | undefined;
    let fileMimeType: string | undefined;
    let docType: 'pdf' | 'image' | 'text' = 'text';

    if (file) {
      if (!file.buffer || file.buffer.length === 0) {
        res.status(400).json({ error: 'The uploaded file appears to be empty. Please choose a valid file.' });
        return;
      }
      const resolvedMime = resolveUploadMimeType(file);
      if (!resolvedMime) {
        res.status(400).json({ error: 'Unsupported file type. Upload a PDF, PNG, JPEG, WebP, or TXT file.' });
        return;
      }
      if (resolvedMime === 'text/plain') {
        textPayload = `${textPayload}\n${file.buffer.toString('utf8')}`.trim();
        if (!textPayload) {
          res.status(400).json({ error: 'The uploaded text file contains no readable instructions.' });
          return;
        }
        docType = 'text';
      } else if (resolvedMime === 'application/pdf') {
        fileBase64 = file.buffer.toString('base64');
        fileMimeType = 'application/pdf';
        docType = 'pdf';
      } else {
        fileBase64 = file.buffer.toString('base64');
        fileMimeType = resolvedMime;
        docType = 'image';
      }
    }

    try {
      const extracted = await extractDischargeInstructions({
        rawText: textPayload || undefined,
        fileBase64,
        fileMimeType,
        existingConditions,
        surgeryType: surgery?.surgeryType,
      });

      const existingMeds = db.medications
        .filter((m) => m.patientId === patientId)
        .map((m) => ({
          name: m.name,
          dosage: m.dosage,
          timing: m.timing,
          sourceCondition: m.sourceCondition,
          unclear: m.needsClarification,
        }));

      const ruleConflicts = detectClinicalConflicts({
        conditions: existingConditions,
        medications: [
          ...existingMeds,
          ...extracted.medications.map((m) => ({
            name: m.name,
            dosage: m.dosage,
            timing: m.timing,
            sourceCondition: conditionLabel || file?.originalname || 'Uploaded discharge',
            unclear: m.unclear,
          })),
        ],
        dietRecommendations: extracted.dietRecommendations,
        activityRestrictions: extracted.activityRestrictions,
      });

      const docId = `doc-${crypto.randomUUID().slice(0, 8)}`;
      const planId = `plan-${crypto.randomUUID().slice(0, 8)}`;
      const nowIso = new Date().toISOString();

      db.documents.unshift({
        id: docId,
        patientId,
        uploadedByUserId: req.currentUser!.id,
        uploadedByName: req.currentUser!.name,
        fileName: file?.originalname || 'pasted_discharge_instructions.txt',
        documentType: docType,
        conditionLabel: conditionLabel || surgery?.surgeryType || 'Discharge summary',
        rawTextExcerpt: (textPayload || extracted.sourceSummary).slice(0, 600),
        extractedData: extracted,
        status: 'extracted',
        uploadedAt: nowIso,
      });

      const hasConflicts =
        ruleConflicts.length > 0 ||
        extracted.potentialConflicts.length > 0 ||
        extracted.unclearItems.length > 0;

      const newPlan = {
        id: planId,
        patientId,
        title: `Extracted Plan — ${conditionLabel || surgery?.surgeryType || 'Discharge Summary'}`,
        status: hasConflicts ? ('conflict_hold' as const) : ('pending_review' as const),
        woundCareInstructions: extracted.woundCareInstructions,
        activityRestrictions: extracted.activityRestrictions,
        dietRecommendations: extracted.dietRecommendations,
        emergencyWarningSigns:
          extracted.emergencyWarningSigns.length > 0
            ? extracted.emergencyWarningSigns
            : ['Chest pain, severe breathing difficulty, or uncontrolled bleeding (emergency)'],
        clarificationNotes: [
          ...extracted.unclearItems,
          ...extracted.medications
            .filter((m) => m.unclear && m.clarificationQuestion)
            .map((m) => `${m.name}: ${m.clarificationQuestion}`),
        ],
        sourceDocumentIds: [docId],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      db.recoveryPlans.unshift(newPlan);

      // Save extracted medications strictly UNVERIFIED until doctor approves
      for (const m of extracted.medications) {
        db.medications.push({
          id: `med-${crypto.randomUUID().slice(0, 8)}`,
          patientId,
          planId,
          name: m.name,
          dosage: m.dosage || 'Unclear',
          frequency: m.frequency,
          timing: m.timing,
          durationDays: m.durationDays ?? 7,
          instructions: m.instructions,
          sourceCondition: m.sourceCondition || conditionLabel || 'Uploaded discharge',
          verifiedByDoctor: false,
          needsClarification: m.unclear,
          clarificationNote: m.clarificationQuestion,
        });
      }

      // Register detected conflicts for doctor review
      const newConflicts = [
        ...ruleConflicts,
        ...extracted.potentialConflicts.map((c) => ({
          category: c.category,
          title: `AI-flagged ${c.category.replace(/_/g, ' ')} review item`,
          description: c.description,
          conflictingSources: [file?.originalname || 'Uploaded discharge', ...existingConditions],
          clarificationRequest: 'Please review and confirm instruction safety before plan activation.',
          severity: c.severity,
          blocksPlanActivation: true,
        })),
      ];

      for (const conflict of newConflicts) {
        db.clinicalConflicts.unshift({
          id: `conf-${crypto.randomUUID().slice(0, 8)}`,
          patientId,
          patientName: patient.name,
          conditions: existingConditions,
          category: conflict.category,
          title: conflict.title,
          description: conflict.description,
          conflictingSources: conflict.conflictingSources,
          clarificationRequest: conflict.clarificationRequest,
          severity: conflict.severity,
          status: 'open',
          blocksPlanActivation: true,
          createdAt: nowIso,
        });
      }

      // Notify assigned doctor
      const doctor = db.doctors.find((d) => d.id === patient.assignedDoctorId);
      if (doctor) {
        db.notifications.unshift({
          id: `notif-${crypto.randomUUID().slice(0, 8)}`,
          recipientUserId: doctor.userId,
          patientId,
          channel: 'in_app',
          title: hasConflicts
            ? `Conflict review required: ${patient.name}`
            : `New extracted plan pending verification: ${patient.name}`,
          message: `Extracted ${extracted.medications.length} medication(s) and care instructions awaiting clinician approval.`,
          severity: hasConflicts ? 'warning' : 'info',
          read: false,
          deliveryStatus: 'delivered',
          createdAt: nowIso,
        });
      }

      // Store preview schedule tasks ONLY on pending plan (do not replace active verified plan until approved)
      const previewTasks = buildDailyScheduleFromExtraction({
        patientId,
        planId,
        recoveryDay: 1,
        scheduledDate: nowIso.slice(0, 10),
        extracted,
      });

      saveDb();
      appendAudit(
        req.currentUser!,
        'DISCHARGE_EXTRACTED',
        'RecoveryPlan',
        planId,
        `Processed discharge upload (${docType}) — awaiting doctor verification. Conflicts flagged: ${newConflicts.length}.`
      );

      res.status(201).json({
        documentId: docId,
        plan: newPlan,
        extracted,
        conflictsDetected: newConflicts,
        previewTasks,
      });
    } catch (err) {
      const status = errorStatus(err);
      const message = err instanceof Error ? err.message : 'Unable to extract discharge instructions.';
      console.error(`[discharge/extract] HTTP ${status}: ${message}`);
      res.status(status).json({ error: message });
    }
  }
);

// ---------- AI Personalized Recovery Assistant ----------
app.post('/api/patients/:patientId/assistant', requireAuth, async (req, res) => {
  const { patientId } = req.params;
  if (!canAccessPatient(req.currentUser!, patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const schema = z.object({
    question: z.string().min(1).max(1000),
    language: z.enum(['en', 'te', 'hi', 'ta', 'kn']).default('en'),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          text: z.string().max(1500),
        })
      )
      .default([]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid question.' });
    return;
  }

  // Immediate local emergency flag screening before waiting on AI
  const urgentCheck = hasImmediateEmergencyRedFlags({}, parsed.data.question);
  if (urgentCheck.urgent) {
    const db = getDb();
    const patient = db.patients.find((p) => p.id === patientId);
    const surgery = db.surgeries.find((s) => s.patientId === patientId);
    if (patient) {
      const nowIso = new Date().toISOString();
      patient.currentRiskLevel = 'RED';
      db.alerts.unshift({
        id: `alert-${crypto.randomUUID().slice(0, 8)}`,
        patientId,
        patientCode: patient.patientCode,
        patientName: patient.name,
        surgeryType: surgery?.surgeryType ?? 'Post-surgery',
        reportedSymptoms: urgentCheck.matchedFlags,
        riskCategory: 'RED',
        reason: `Urgent wording detected in assistant chat: ${urgentCheck.matchedFlags.join(', ')}`,
        recommendedNextAction: 'Advise immediate emergency care and contact patient promptly.',
        status: 'new',
        alertType: 'symptom',
        createdAt: nowIso,
        updatedAt: nowIso,
        isDemo: patient.isDemo,
      });
      saveDb();
    }
    res.json({
      reply:
        'What you described may be an urgent warning sign. Please seek immediate emergency medical care or call emergency services (108 / 112 or your local emergency number) right away. Do not wait for a reply in this app.',
      escalateUrgent: true,
      immediateEmergencyRule: true,
    });
    return;
  }

  const bundle = buildPatientFullBundle(patientId);
  if (!bundle) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }
  const verifiedMeds = bundle.medications
    .filter((m) => m.verifiedByDoctor)
    .map((m) => `${m.name} ${m.dosage}, ${m.frequency} at ${m.timing.join(' & ')} (${m.instructions})`);

  try {
    const result = await runRecoveryAssistant({
      question: parsed.data.question,
      language: parsed.data.language as SupportedLanguage,
      history: parsed.data.history,
      verifiedContext: {
        patientName: bundle.patient.name,
        surgeryType: bundle.surgery?.surgeryType ?? 'Post-surgery',
        recoveryDay: bundle.metrics.recoveryDay,
        medications: verifiedMeds,
        woundCare: bundle.activePlan?.woundCareInstructions ?? [],
        activity: bundle.activePlan?.activityRestrictions ?? [],
        diet: bundle.activePlan?.dietRecommendations ?? [],
        appointments: bundle.appointments
          .filter((a) => a.status === 'upcoming')
          .map((a) => `${a.title} on ${a.date} at ${a.time} (${a.location})`),
        warningSigns: bundle.activePlan?.emergencyWarningSigns ?? [],
        pendingReviewNote:
          bundle.activePlan?.status === 'conflict_hold' ||
          bundle.pendingPlans.some((p) => p.status === 'conflict_hold')
            ? 'Some newly uploaded instructions are currently paused awaiting doctor conflict review.'
            : undefined,
      },
    });
    res.json(result);
  } catch (err) {
    res.status(errorStatus(err)).json({ error: err instanceof Error ? err.message : 'Assistant error.' });
  }
});

// ---------- Multilingual Instruction Translation ----------
app.post('/api/ai/translate', requireAuth, async (req, res) => {
  const schema = z.object({
    targetLanguage: z.enum(['en', 'te', 'hi', 'ta', 'kn']),
    items: z.array(z.string().max(600)).min(1).max(20),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid translation request.' });
    return;
  }
  try {
    const translated = await translateInstructions(parsed.data);
    res.json({ translatedItems: translated });
  } catch (err) {
    res.status(errorStatus(err)).json({ error: err instanceof Error ? err.message : 'Translation failed.' });
  }
});

// ---------- Doctor Dashboard & Clinical Operations ----------
app.get('/api/doctor/overview', requireAuth, requireRole('doctor', 'admin'), (req, res) => {
  const db = getDb();
  const docProfile =
    req.currentUser!.role === 'doctor'
      ? db.doctors.find((d) => d.userId === req.currentUser!.id)
      : null;

  const assignedPatients =
    req.currentUser!.role === 'admin'
      ? db.patients
      : db.patients.filter((p) => p.assignedDoctorId === docProfile?.id);

  const bundles = assignedPatients
    .map((p) => buildPatientFullBundle(p.id))
    .filter((b): b is NonNullable<typeof b> => b !== null);

  const patientIds = new Set(assignedPatients.map((p) => p.id));
  const alerts = db.alerts
    .filter((a) => patientIds.has(a.patientId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const conflicts = db.clinicalConflicts
    .filter((c) => patientIds.has(c.patientId))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const stats = {
    totalAssigned: bundles.length,
    recoveringNormally: bundles.filter((b) => b.patient.currentRiskLevel === 'GREEN').length,
    needsAttention: bundles.filter((b) => b.patient.currentRiskLevel === 'YELLOW').length,
    urgentAlerts: alerts.filter((a) => a.riskCategory === 'RED' && a.status !== 'resolved').length,
    missedCheckIns: bundles.filter((b) => b.nonResponse.stage !== 'ok').length,
    pendingReviews:
      bundles.reduce((acc, b) => acc + b.pendingPlans.length, 0) +
      conflicts.filter((c) => c.status !== 'resolved').length,
  };

  res.json({
    doctor: docProfile ?? db.doctors[0] ?? null,
    stats,
    patients: bundles,
    alerts,
    conflicts,
    notifications: db.notifications
      .filter((n) => n.recipientUserId === req.currentUser!.id || req.currentUser!.role === 'admin')
      .slice(0, 30),
  });
});

app.patch('/api/alerts/:alertId', requireAuth, requireRole('doctor', 'admin'), (req, res) => {
  const schema = z.object({
    status: z.enum(['new', 'acknowledged', 'contacting', 'escalated', 'resolved']),
    resolutionNote: z.string().max(600).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid alert update.' });
    return;
  }
  const db = getDb();
  const alert = db.alerts.find((a) => a.id === req.params.alertId);
  if (!alert) {
    res.status(404).json({ error: 'Alert not found.' });
    return;
  }
  if (!canAccessPatient(req.currentUser!, alert.patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  alert.status = parsed.data.status;
  alert.updatedAt = new Date().toISOString();
  if (parsed.data.resolutionNote) alert.resolutionNote = parsed.data.resolutionNote;
  if (parsed.data.status === 'resolved') alert.resolvedAt = alert.updatedAt;

  saveDb();
  appendAudit(
    req.currentUser!,
    'ALERT_STATUS_UPDATED',
    'Alert',
    alert.id,
    `Alert for ${alert.patientName} changed to ${alert.status}.`
  );
  res.json({ alert });
});

app.post('/api/patients/:patientId/risk-override', requireAuth, requireRole('doctor', 'admin'), (req, res) => {
  const { patientId } = req.params;
  if (!canAccessPatient(req.currentUser!, patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const schema = z.object({
    level: z.enum(['GREEN', 'YELLOW', 'RED']),
    reason: z.string().min(3).max(400),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a risk level and clinical reason.' });
    return;
  }
  const db = getDb();
  const patient = db.patients.find((p) => p.id === patientId);
  if (!patient) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }
  const nowIso = new Date().toISOString();
  patient.currentRiskLevel = parsed.data.level;
  patient.riskOverrideByDoctor = {
    level: parsed.data.level,
    reason: parsed.data.reason,
    doctorName: req.currentUser!.name,
    overriddenAt: nowIso,
  };
  saveDb();
  appendAudit(
    req.currentUser!,
    'RISK_OVERRIDE',
    'Patient',
    patientId,
    `Clinician overrode risk level to ${parsed.data.level}: ${parsed.data.reason}`
  );
  res.json({ patient });
});

app.post('/api/patients/:patientId/notes', requireAuth, requireRole('doctor', 'admin'), (req, res) => {
  const { patientId } = req.params;
  if (!canAccessPatient(req.currentUser!, patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const schema = z.object({
    content: z.string().min(2).max(1200),
    observationType: z
      .enum(['clinician_confirmed', 'care_instruction', 'follow_up_call'])
      .default('clinician_confirmed'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Note text is required.' });
    return;
  }
  const db = getDb();
  const docProfile = db.doctors.find((d) => d.userId === req.currentUser!.id);
  const note = {
    id: `note-${crypto.randomUUID().slice(0, 8)}`,
    patientId,
    doctorId: docProfile?.id ?? 'admin',
    doctorName: req.currentUser!.name,
    content: parsed.data.content.trim(),
    observationType: parsed.data.observationType,
    createdAt: new Date().toISOString(),
  };
  db.doctorNotes.unshift(note);
  saveDb();
  appendAudit(req.currentUser!, 'CLINICAL_NOTE_ADDED', 'DoctorNote', note.id, `Added ${note.observationType} note.`);
  res.status(201).json({ note });
});

app.post('/api/patients/:patientId/send-reminder', requireAuth, requireRole('doctor', 'admin'), (req, res) => {
  const { patientId } = req.params;
  if (!canAccessPatient(req.currentUser!, patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const schema = z.object({
    channel: z.enum(['in_app', 'email', 'sms']).default('in_app'),
    message: z.string().min(3).max(400),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid message.' });
    return;
  }
  const db = getDb();
  const patient = db.patients.find((p) => p.id === patientId);
  if (!patient) {
    res.status(404).json({ error: 'Patient not found.' });
    return;
  }
  const configured =
    parsed.data.channel === 'in_app' ||
    (parsed.data.channel === 'email' && db.settings.emailProviderConfigured) ||
    (parsed.data.channel === 'sms' && db.settings.smsProviderConfigured);

  const notif = {
    id: `notif-${crypto.randomUUID().slice(0, 8)}`,
    recipientUserId: patient.userId,
    patientId,
    channel: parsed.data.channel,
    title: `Care team message from ${req.currentUser!.name}`,
    message: parsed.data.message,
    severity: 'info' as const,
    read: false,
    deliveryStatus: configured
      ? ('delivered' as const)
      : ('queued_external_not_configured' as const),
    createdAt: new Date().toISOString(),
  };
  db.notifications.unshift(notif);
  saveDb();
  appendAudit(req.currentUser!, 'REMINDER_SENT', 'Notification', notif.id, `Sent ${parsed.data.channel} reminder to ${patient.name}.`);
  res.status(201).json({ notification: notif });
});

app.post('/api/plans/:planId/approve', requireAuth, requireRole('doctor', 'admin'), (req, res) => {
  const db = getDb();
  const plan = db.recoveryPlans.find((p) => p.id === req.params.planId);
  if (!plan) {
    res.status(404).json({ error: 'Recovery plan not found.' });
    return;
  }
  if (!canAccessPatient(req.currentUser!, plan.patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const openConflicts = db.clinicalConflicts.filter(
    (c) => c.patientId === plan.patientId && c.blocksPlanActivation && c.status !== 'resolved'
  );
  if (openConflicts.length > 0) {
    res.status(409).json({
      error: `Resolve ${openConflicts.length} open clinical instruction conflict(s) before activating this plan.`,
    });
    return;
  }

  const nowIso = new Date().toISOString();
  plan.status = 'verified';
  plan.verifiedByDoctorId = req.currentUser!.id;
  plan.verifiedByDoctorName = req.currentUser!.name;
  plan.verifiedAt = nowIso;
  plan.updatedAt = nowIso;

  // Verify medications under this plan and generate daily tasks
  const planMeds = db.medications.filter((m) => m.planId === plan.id);
  for (const med of planMeds) {
    med.verifiedByDoctor = true;
    med.needsClarification = false;
  }
  for (const docId of plan.sourceDocumentIds) {
    const doc = db.documents.find((d) => d.id === docId);
    if (doc) doc.status = 'verified';
  }

  const tasks = buildDailyScheduleFromExtraction({
    patientId: plan.patientId,
    planId: plan.id,
    recoveryDay: 1,
    scheduledDate: nowIso.slice(0, 10),
    extracted: {
      medications: planMeds.map((m) => ({
        name: m.name,
        dosage: m.dosage,
        frequency: m.frequency,
        timing: m.timing,
        durationDays: m.durationDays,
        instructions: m.instructions,
        unclear: false,
      })),
      woundCareInstructions: plan.woundCareInstructions,
      activityRestrictions: plan.activityRestrictions,
      dietRecommendations: plan.dietRecommendations,
      followUpDates: [],
      emergencyWarningSigns: plan.emergencyWarningSigns,
      unclearItems: [],
      potentialConflicts: [],
      sourceSummary: plan.title,
    },
  });
  db.dailyTasks.push(...tasks);

  saveDb();
  appendAudit(req.currentUser!, 'PLAN_APPROVED', 'RecoveryPlan', plan.id, `Doctor verified and activated plan "${plan.title}".`);
  res.json({ plan, generatedTasksCount: tasks.length });
});

app.patch('/api/conflicts/:conflictId', requireAuth, requireRole('doctor', 'admin'), (req, res) => {
  const schema = z.object({
    status: z.enum(['open', 'clarification_sent', 'resolved']),
    resolutionNote: z.string().max(600).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conflict update.' });
    return;
  }
  const db = getDb();
  const conflict = db.clinicalConflicts.find((c) => c.id === req.params.conflictId);
  if (!conflict) {
    res.status(404).json({ error: 'Conflict record not found.' });
    return;
  }
  if (!canAccessPatient(req.currentUser!, conflict.patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  conflict.status = parsed.data.status;
  if (parsed.data.resolutionNote) conflict.resolutionNote = parsed.data.resolutionNote;
  if (parsed.data.status === 'resolved') {
    conflict.resolvedByDoctorName = req.currentUser!.name;
    conflict.resolvedAt = new Date().toISOString();
    // Mark any related plan ready for review if no remaining blocking conflicts
    const remaining = db.clinicalConflicts.filter(
      (c) => c.patientId === conflict.patientId && c.blocksPlanActivation && c.status !== 'resolved'
    );
    if (remaining.length === 0) {
      const heldPlan = db.recoveryPlans.find(
        (p) => p.patientId === conflict.patientId && p.status === 'conflict_hold'
      );
      if (heldPlan) heldPlan.status = 'pending_review';
    }
  }
  saveDb();
  appendAudit(
    req.currentUser!,
    'CONFLICT_UPDATED',
    'ClinicalConflict',
    conflict.id,
    `Conflict "${conflict.title}" marked ${conflict.status}.`
  );
  res.json({ conflict });
});

app.post('/api/appointments', requireAuth, (req, res) => {
  const schema = z.object({
    patientId: z.string().min(1),
    title: z.string().min(2).max(120),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    time: z.string().regex(/^\d{2}:\d{2}$/),
    location: z.string().min(2).max(120),
    type: z.enum(['follow_up', 'wound_check', 'physio', 'teleconsult']).default('follow_up'),
    notes: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please fill out all appointment fields.' });
    return;
  }
  if (!canAccessPatient(req.currentUser!, parsed.data.patientId)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }
  const db = getDb();
  const patient = db.patients.find((p) => p.id === parsed.data.patientId);
  const doctor = db.doctors.find((d) => d.id === patient?.assignedDoctorId) ?? db.doctors[0];
  const appt = {
    id: `appt-${crypto.randomUUID().slice(0, 8)}`,
    patientId: parsed.data.patientId,
    doctorId: doctor?.id ?? 'doc-sharma',
    doctorName: doctor?.name ?? 'Assigned Physician',
    title: parsed.data.title,
    date: parsed.data.date,
    time: parsed.data.time,
    location: parsed.data.location,
    type: parsed.data.type,
    status: 'upcoming' as const,
    notes: parsed.data.notes,
  };
  db.appointments.push(appt);
  saveDb();
  appendAudit(req.currentUser!, 'APPOINTMENT_CREATED', 'Appointment', appt.id, `Scheduled ${appt.title} for ${appt.date}.`);
  res.status(201).json({ appointment: appt });
});

// ---------- Admin Endpoints ----------
app.get('/api/admin/overview', requireAuth, requireRole('admin'), (_req, res) => {
  const db = getDb();
  res.json({
    users: db.users,
    patientsCount: db.patients.length,
    doctorsCount: db.doctors.length,
    alerts: db.alerts.slice(0, 50),
    notifications: db.notifications.slice(0, 50),
    auditLogs: db.auditLogs.slice(0, 80),
    settings: db.settings,
  });
});

app.patch('/api/admin/users/:userId', requireAuth, requireRole('admin'), (req, res) => {
  const schema = z.object({
    active: z.boolean().optional(),
    role: z.enum(['patient', 'doctor', 'admin']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid account update.' });
    return;
  }
  const db = getDb();
  const user = db.users.find((u) => u.id === req.params.userId);
  if (!user) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  if (parsed.data.active !== undefined) user.active = parsed.data.active;
  if (parsed.data.role !== undefined) user.role = parsed.data.role;
  saveDb();
  appendAudit(req.currentUser!, 'USER_ACCOUNT_UPDATED', 'User', user.id, `Updated account active=${user.active}, role=${user.role}.`);
  res.json({ user });
});

app.patch('/api/admin/settings', requireAuth, requireRole('admin'), (req, res) => {
  const schema = z.object({
    nonResponseFirstReminderMinutes: z.number().int().min(30).max(72 * 60).optional(),
    nonResponseSecondReminderMinutes: z.number().int().min(60).max(96 * 60).optional(),
    nonResponseEscalationMinutes: z.number().int().min(120).max(120 * 60).optional(),
    emergencyPhoneLabel: z.string().min(3).max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings values.' });
    return;
  }
  const db = getDb();
  Object.assign(db.settings, parsed.data);
  saveDb();
  appendAudit(req.currentUser!, 'SETTINGS_UPDATED', 'AppSettings', 'global', 'Updated escalation interval and emergency contact settings.');
  res.json({ settings: db.settings });
});

// Handle upload, JSON parse, and API errors cleanly
app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'File is too large. Please upload a file smaller than 5 MB.' });
      return;
    }
    res.status(400).json({ error: `Upload error: ${err.message}` });
    return;
  }
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({ error: 'Invalid JSON request payload.' });
    return;
  }
  if (err instanceof Error && /Unsupported file type/.test(err.message)) {
    res.status(400).json({ error: err.message });
    return;
  }
  if (req.path.startsWith('/api/')) {
    console.error(`[api error] ${req.method} ${req.path}:`, err instanceof Error ? err.message : String(err));
    res.status(errorStatus(err)).json({
      error: err instanceof Error ? err.message : 'Unexpected server error.',
    });
    return;
  }
  next(err);
});

async function startServer() {
  getDb(); // Ensure seed initialized

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Home Alone After Surgery server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
