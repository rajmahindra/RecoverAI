import { GoogleGenAI } from '@google/genai';
import type { ExtractedDischargeData, SupportedLanguage } from '../src/types/clinical';
import { getLanguageInfo } from '../src/utils/clinicalRules';

const GEMINI_MODEL = 'gemini-helium';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error(
      'GEMINI_API_KEY is not configured. Add your Gemini API key in Settings > Secrets to enable AI processing.'
    );
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function handleGeminiError(error: unknown): never {
  if (error && typeof error === 'object' && 'statusCode' in error) {
    throw error;
  }
  const message = error instanceof Error ? error.message : String(error);
  const rawStatus =
    error && typeof error === 'object' && 'status' in error
      ? Number((error as { status?: number }).status)
      : NaN;

  let statusCode = 502;
  let friendly = `Gemini AI request failed: ${message}`;

  if (rawStatus === 401 || rawStatus === 403 || /API_KEY_INVALID|permission|unauthenticated/i.test(message)) {
    statusCode = 503;
    friendly = 'Gemini API key appears invalid or lacks permission. Check GEMINI_API_KEY in Settings > Secrets.';
  } else if (rawStatus === 429 || /quota|rate limit|resource_exhausted/i.test(message)) {
    statusCode = 429;
    friendly = 'Gemini AI rate limit reached. Please wait a moment and try again.';
  } else if (rawStatus === 404 || /model.*not found/i.test(message)) {
    statusCode = 502;
    friendly = `Configured Gemini model (${GEMINI_MODEL}) is unavailable. Please retry or check model access.`;
  } else if (/timeout|timed out|abort/i.test(message)) {
    statusCode = 504;
    friendly = 'Gemini AI took too long to process the document. Try a smaller file or clearer image.';
  }

  const err = new Error(friendly);
  (err as Error & { statusCode?: number }).statusCode = statusCode;
  throw err;
}

function parseJsonObject<T>(rawText: string | undefined): T {
  const cleaned = (rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  if (!cleaned) {
    const err = new Error('Model returned an empty extraction result.');
    (err as Error & { statusCode?: number }).statusCode = 502;
    throw err;
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const err = new Error('Model returned malformed JSON. Please retry the extraction.');
    (err as Error & { statusCode?: number }).statusCode = 502;
    throw err;
  }
}

function normalizeExtractedData(raw: Partial<ExtractedDischargeData>): ExtractedDischargeData {
  return {
    medications: Array.isArray(raw.medications)
      ? raw.medications
          .filter((m): m is NonNullable<typeof m> => Boolean(m && typeof m.name === 'string' && m.name.trim()))
          .map((m) => ({
            name: m.name.trim(),
            dosage: typeof m.dosage === 'string' && m.dosage.trim() ? m.dosage.trim() : 'Unclear',
            frequency: typeof m.frequency === 'string' && m.frequency.trim() ? m.frequency.trim() : 'Unclear',
            timing: Array.isArray(m.timing)
              ? m.timing.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim())
              : [],
            durationDays: typeof m.durationDays === 'number' && Number.isFinite(m.durationDays) ? m.durationDays : null,
            instructions: typeof m.instructions === 'string' ? m.instructions.trim() : '',
            unclear: Boolean(m.unclear),
            clarificationQuestion: typeof m.clarificationQuestion === 'string' && m.clarificationQuestion.trim()
              ? m.clarificationQuestion.trim()
              : undefined,
            sourceCondition: typeof m.sourceCondition === 'string' && m.sourceCondition.trim()
              ? m.sourceCondition.trim()
              : undefined,
          }))
      : [],
    woundCareInstructions: Array.isArray(raw.woundCareInstructions)
      ? raw.woundCareInstructions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    activityRestrictions: Array.isArray(raw.activityRestrictions)
      ? raw.activityRestrictions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    dietRecommendations: Array.isArray(raw.dietRecommendations)
      ? raw.dietRecommendations.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    followUpDates: Array.isArray(raw.followUpDates)
      ? raw.followUpDates
          .filter((f): f is NonNullable<typeof f> => Boolean(f && typeof f.date === 'string' && typeof f.purpose === 'string'))
          .map((f) => ({
            date: f.date.trim(),
            purpose: f.purpose.trim(),
            location: typeof f.location === 'string' && f.location.trim() ? f.location.trim() : undefined,
          }))
      : [],
    emergencyWarningSigns: Array.isArray(raw.emergencyWarningSigns)
      ? raw.emergencyWarningSigns.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    unclearItems: Array.isArray(raw.unclearItems)
      ? raw.unclearItems.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    potentialConflicts: Array.isArray(raw.potentialConflicts)
      ? raw.potentialConflicts
          .filter((c): c is NonNullable<typeof c> => Boolean(c && typeof c.description === 'string'))
          .map((c) => ({
            category: c.category === 'medication' || c.category === 'diet' || c.category === 'activity' || c.category === 'missing_info'
              ? c.category
              : 'missing_info',
            description: c.description.trim(),
            severity: c.severity === 'high' ? 'high' : 'moderate',
          }))
      : [],
    sourceSummary: typeof raw.sourceSummary === 'string' && raw.sourceSummary.trim()
      ? raw.sourceSummary.trim()
      : 'Extracted discharge instructions awaiting clinician verification.',
  };
}

const DISCHARGE_EXTRACTION_SCHEMA = {
  type: 'object',
  properties: {
    medications: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          dosage: { type: 'string' },
          frequency: { type: 'string' },
          timing: { type: 'array', items: { type: 'string' } },
          durationDays: { type: ['integer', 'null'] },
          instructions: { type: 'string' },
          unclear: { type: 'boolean' },
          clarificationQuestion: { type: 'string' },
          sourceCondition: { type: 'string' },
        },
        required: ['name', 'dosage', 'frequency', 'timing', 'instructions', 'unclear'],
      },
    },
    woundCareInstructions: { type: 'array', items: { type: 'string' } },
    activityRestrictions: { type: 'array', items: { type: 'string' } },
    dietRecommendations: { type: 'array', items: { type: 'string' } },
    followUpDates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: { type: 'string' },
          purpose: { type: 'string' },
          location: { type: 'string' },
        },
        required: ['date', 'purpose'],
      },
    },
    emergencyWarningSigns: { type: 'array', items: { type: 'string' } },
    unclearItems: { type: 'array', items: { type: 'string' } },
    potentialConflicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: ['medication', 'diet', 'activity', 'missing_info'] },
          description: { type: 'string' },
          severity: { type: 'string', enum: ['moderate', 'high'] },
        },
        required: ['category', 'description', 'severity'],
      },
    },
    sourceSummary: { type: 'string' },
  },
  required: [
    'medications',
    'woundCareInstructions',
    'activityRestrictions',
    'dietRecommendations',
    'followUpDates',
    'emergencyWarningSigns',
    'unclearItems',
    'potentialConflicts',
    'sourceSummary',
  ],
};

export async function extractDischargeInstructions(params: {
  rawText?: string;
  fileBase64?: string;
  fileMimeType?: string;
  existingConditions: string[];
  surgeryType?: string;
}): Promise<ExtractedDischargeData> {
  const ai = getGeminiClient();

  const prompt = `Extract structured post-discharge recovery instructions from the provided hospital discharge material.
Patient surgery context: ${params.surgeryType ?? 'Post-surgery discharge'}.
Known existing medical conditions: ${params.existingConditions.join(', ') || 'None recorded'}.

CRITICAL SAFETY RULES:
- NEVER invent medication dosages, frequencies, or durations. If missing or ambiguous, set dosage to "Unclear", unclear to true, and write a clear clarificationQuestion.
- NEVER change prescribed treatments.
- Highlight any conflicts with known conditions (e.g., sugar/sweet liquids with Diabetes, high salt with Hypertension, NSAIDs with blood thinners, bed rest vs walking).
- Use 24-hour HH:mm strings for timing when clearly stated (e.g., ["08:00", "20:00"]). If unclear, provide an empty timing array.
- Keep wording simple and clear for patients recovering at home.

${params.rawText ? `Discharge text:\n${params.rawText}` : 'See attached discharge document/image.'}`;

  const inputBlocks: Array<
    | { type: 'text'; text: string }
    | { type: 'image'; mime_type: string; data: string }
    | { type: 'document'; mime_type: string; data: string }
  > = [];

  if (params.fileBase64 && params.fileMimeType) {
    if (params.fileMimeType.startsWith('image/')) {
      inputBlocks.push({
        type: 'image',
        mime_type: params.fileMimeType,
        data: params.fileBase64,
      });
    } else if (params.fileMimeType === 'application/pdf') {
      inputBlocks.push({
        type: 'document',
        mime_type: 'application/pdf',
        data: params.fileBase64,
      });
    }
  }
  inputBlocks.push({ type: 'text', text: prompt });

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      input: inputBlocks,
      system_instruction:
        'You are a careful clinical discharge instruction extraction tool. Return strictly valid JSON matching the requested schema. Never invent dosages or medical advice.',
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: DISCHARGE_EXTRACTION_SCHEMA,
      },
      store: false,
    });

    const parsed = parseJsonObject<Partial<ExtractedDischargeData>>(interaction.output_text);
    return normalizeExtractedData(parsed);
  } catch (error) {
    handleGeminiError(error);
  }
}

export async function runRecoveryAssistant(params: {
  question: string;
  language: SupportedLanguage;
  verifiedContext: {
    patientName: string;
    surgeryType: string;
    recoveryDay: number;
    medications: string[];
    woundCare: string[];
    activity: string[];
    diet: string[];
    appointments: string[];
    warningSigns: string[];
    pendingReviewNote?: string;
  };
  history: Array<{ role: 'user' | 'assistant'; text: string }>;
}): Promise<{ reply: string; escalateUrgent: boolean }> {
  const ai = getGeminiClient();
  const lang = getLanguageInfo(params.language);

  const systemInstruction = `You are a calm, empathetic post-surgery recovery assistant for "Home Alone After Surgery".
Respond in ${lang.label} (${lang.nativeLabel}) using short, simple sentences suitable for elderly patients.

GROUNDING RULE:
Answer ONLY using the verified doctor-approved recovery instructions below.
Do NOT invent medication dosages, diagnoses, or unverified medical advice.
If the answer is not covered in the verified instructions, politely say you do not have that verified instruction and advise contacting the care team.
If the patient mentions severe symptoms (chest pain, difficulty breathing, uncontrolled bleeding, fainting, confusion, high fever), advise seeking IMMEDIATE emergency medical care right away and set escalateUrgent to true.
Never tell a patient to double a missed medication dose.

VERIFIED PATIENT CONTEXT:
Patient: ${params.verifiedContext.patientName} | Surgery: ${params.verifiedContext.surgeryType} | Recovery Day: ${params.verifiedContext.recoveryDay}
Verified Medications: ${params.verifiedContext.medications.join('; ') || 'None active'}
Wound Care: ${params.verifiedContext.woundCare.join('; ') || 'Contact care team'}
Activity Guidance: ${params.verifiedContext.activity.join('; ') || 'Contact care team'}
Diet Recommendations: ${params.verifiedContext.diet.join('; ') || 'Contact care team'}
Upcoming Appointments: ${params.verifiedContext.appointments.join('; ') || 'None scheduled'}
Emergency Warning Signs: ${params.verifiedContext.warningSigns.join('; ')}
${params.verifiedContext.pendingReviewNote ? `Pending review notice: ${params.verifiedContext.pendingReviewNote}` : ''}`;

  const historyText = params.history
    .slice(-6)
    .map((h) => `${h.role === 'user' ? 'Patient' : 'Assistant'}: ${h.text}`)
    .join('\n');

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      input: `${historyText ? `Recent conversation:\n${historyText}\n\n` : ''}Patient question: ${params.question}`,
      system_instruction: systemInstruction,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            escalateUrgent: { type: 'boolean' },
          },
          required: ['reply', 'escalateUrgent'],
        },
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
      reply?: string;
      escalateUrgent?: boolean;
    };
    return {
      reply:
        parsed.reply ||
        'I could not confirm that from your verified instructions. Please contact your care team.',
      escalateUrgent: Boolean(parsed.escalateUrgent),
    };
  } catch (error) {
    handleGeminiError(error);
  }
}

export async function generateCheckInExplanation(params: {
  language: SupportedLanguage;
  surgeryType: string;
  recoveryDay: number;
  riskLevel: 'GREEN' | 'YELLOW' | 'RED';
  reasons: string[];
  patientNotes: string;
}): Promise<{ patientMessage: string; clinicianSummary: string }> {
  const ai = getGeminiClient();
  const lang = getLanguageInfo(params.language);

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      input: `Surgery: ${params.surgeryType}, Recovery Day ${params.recoveryDay}.
Approved rule triage level: ${params.riskLevel}.
Matched clinical warning reasons: ${params.reasons.join('; ')}.
Patient free-text note: ${params.patientNotes || 'None'}.

Write:
1. patientMessage: a warm, simple 2-3 sentence message in ${lang.label} (${lang.nativeLabel}) explaining what to do next WITHOUT diagnosing any disease and matching the urgency level (${params.riskLevel}).
2. clinicianSummary: a concise 1-2 sentence neutral summary in English for the assigned doctor clearly noting these are patient-reported observations (not a confirmed diagnosis).`,
      system_instruction:
        'You are a careful post-discharge care communicator. Never diagnose conditions. Never downgrade a RED urgent alert.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            patientMessage: { type: 'string' },
            clinicianSummary: { type: 'string' },
          },
          required: ['patientMessage', 'clinicianSummary'],
        },
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
      patientMessage?: string;
      clinicianSummary?: string;
    };
    return {
      patientMessage: parsed.patientMessage || 'Thank you for completing your check-in.',
      clinicianSummary:
        parsed.clinicianSummary || 'Patient-reported check-in logged for review.',
    };
  } catch (error) {
    handleGeminiError(error);
  }
}

export async function translateInstructions(params: {
  targetLanguage: SupportedLanguage;
  items: string[];
}): Promise<string[]> {
  if (params.targetLanguage === 'en' || params.items.length === 0) {
    return params.items;
  }
  const ai = getGeminiClient();
  const lang = getLanguageInfo(params.targetLanguage);

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      input: `Translate these post-surgery home care instructions into simple, warm, easy-to-read ${lang.label} (${lang.nativeLabel}) suitable for elderly patients. Keep medicine names, numbers, doses, and times exact and unchanged.\n\nItems:\n${JSON.stringify(params.items)}`,
      system_instruction:
        'Preserve exact medication names, doses, units, and times. Return the translated array in the exact same order.',
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            translatedItems: {
              type: 'array',
              items: { type: 'string' },
            },
          },
          required: ['translatedItems'],
        },
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
      translatedItems?: string[];
    };
    return parsed.translatedItems && parsed.translatedItems.length === params.items.length
      ? parsed.translatedItems
      : params.items;
  } catch (error) {
    handleGeminiError(error);
  }
}

export async function generateCheckInFollowUpPrompt(params: {
  language: SupportedLanguage;
  questionIndex: number;
  baseQuestion: string;
  previousAnswerSummary?: string;
}): Promise<string> {
  const ai = getGeminiClient();
  const lang = getLanguageInfo(params.language);

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      input: `You are asking step ${params.questionIndex + 1} of a gentle daily post-surgery check-in.
Previous patient answer context: ${params.previousAnswerSummary || 'First question'}.
Core question to ask in one short empathetic sentence: "${params.baseQuestion}".
Output the question in ${lang.label} (${lang.nativeLabel}). If the previous answer noted discomfort, pain, or fever, briefly acknowledge it warmly first before asking this question. Ask ONLY one question.`,
      system_instruction:
        'Keep language extremely simple, warm, and reassuring for elderly patients. Do not diagnose.',
      store: false,
    });
    return interaction.output_text?.trim() || params.baseQuestion;
  } catch (error) {
    handleGeminiError(error);
  }
}
