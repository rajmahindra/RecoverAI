import type {
  DailyCheckIn,
  DailyTask,
  ExtractedDischargeData,
  NonResponseStage,
  RiskLevel,
  SupportedLanguage,
  SymptomAnswers,
} from '../types/clinical';

export interface RiskClassificationResult {
  level: RiskLevel;
  reasons: string[];
  recommendedAction: string;
  emergencyGuidanceTriggered: boolean;
}

export interface ConflictDetectionInput {
  conditions: string[];
  medications: Array<{
    name: string;
    dosage: string;
    timing: string[];
    sourceCondition?: string;
    unclear?: boolean;
  }>;
  dietRecommendations: string[];
  activityRestrictions: string[];
}

export interface DetectedConflict {
  category: 'medication' | 'diet' | 'activity' | 'missing_info';
  title: string;
  description: string;
  conflictingSources: string[];
  clarificationRequest: string;
  severity: 'moderate' | 'high';
  blocksPlanActivation: boolean;
}

export interface LanguageMetadata {
  code: SupportedLanguage;
  label: string;
  nativeLabel: string;
  speechLocale: string;
}

export const SUPPORTED_LANGUAGES: LanguageMetadata[] = [
  { code: 'en', label: 'English', nativeLabel: 'English', speechLocale: 'en-IN' },
  { code: 'te', label: 'Telugu', nativeLabel: 'తెలుగు', speechLocale: 'te-IN' },
  { code: 'hi', label: 'Hindi', nativeLabel: 'हिन्दी', speechLocale: 'hi-IN' },
  { code: 'ta', label: 'Tamil', nativeLabel: 'தமிழ்', speechLocale: 'ta-IN' },
  { code: 'kn', label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', speechLocale: 'kn-IN' },
];

export function getLanguageInfo(code: SupportedLanguage): LanguageMetadata {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0];
}

export function hasImmediateEmergencyRedFlags(
  answers: Partial<SymptomAnswers>,
  freeText = ''
): { urgent: boolean; matchedFlags: string[] } {
  const matched: string[] = [];
  if (answers.chestPain) matched.push('Chest pain reported');
  if (answers.difficultyBreathing) matched.push('Difficulty breathing reported');
  if (answers.faintingOrConfusion) matched.push('Fainting or sudden confusion reported');

  const lowered = `${freeText} ${answers.freeTextNotes ?? ''}`.toLowerCase();
  if (/uncontrolled bleeding|gushing blood|soaking through/.test(lowered)) {
    matched.push('Possible uncontrolled bleeding described');
  }
  if (/can'?t breathe|cannot breathe|shortness of breath|gasping/.test(lowered)) {
    matched.push('Severe breathing difficulty described');
  }
  if (/chest pain|chest tightness|heart pain/.test(lowered)) {
    matched.push('Chest pain described');
  }
  if (/faint|passed out|unconscious|confused|cannot wake/.test(lowered)) {
    matched.push('Loss of consciousness or confusion described');
  }

  return { urgent: matched.length > 0, matchedFlags: Array.from(new Set(matched)) };
}

/**
 * Deterministic clinician-approved warning-sign rule engine.
 * Never diagnoses conditions; classifies monitoring urgency only and
 * immediately escalates critical red flags without waiting for AI calls.
 */
export function classifySymptomRisk(
  answers: SymptomAnswers,
  previousCheckIns: DailyCheckIn[] = [],
  _surgeryType = 'General Surgery',
  _recoveryDay = 1
): RiskClassificationResult {
  const redReasons: string[] = [];
  const yellowReasons: string[] = [];

  const immediate = hasImmediateEmergencyRedFlags(answers, answers.freeTextNotes);
  if (immediate.urgent) {
    redReasons.push(...immediate.matchedFlags);
  }

  const latestPrev = previousCheckIns
    .slice()
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())[0];

  // Temperature thresholds (in Celsius)
  if (typeof answers.temperatureC === 'number') {
    if (answers.temperatureC >= 38.5) {
      redReasons.push(`High fever recorded (${answers.temperatureC.toFixed(1)}°C / >= 38.5°C)`);
    } else if (answers.temperatureC >= 37.8) {
      yellowReasons.push(`Low-grade or rising fever (${answers.temperatureC.toFixed(1)}°C)`);
    }
  } else if (answers.hasFever) {
    yellowReasons.push('Patient reported feeling feverish (temperature not entered)');
  }

  // Pain thresholds & trend
  if (answers.painLevel >= 8) {
    redReasons.push(`Severe pain score (${answers.painLevel}/10)`);
  } else if (answers.painLevel >= 6) {
    if (latestPrev && answers.painLevel - latestPrev.answers.painLevel >= 2) {
      redReasons.push(
        `Rapidly increasing pain (${latestPrev.answers.painLevel}/10 to ${answers.painLevel}/10)`
      );
    } else {
      yellowReasons.push(`Moderate-to-high pain score (${answers.painLevel}/10)`);
    }
  } else if (latestPrev && answers.painLevel - latestPrev.answers.painLevel >= 3) {
    yellowReasons.push(
      `Noticeable increase in pain compared with previous check-in (${latestPrev.answers.painLevel} to ${answers.painLevel}/10)`
    );
  }

  // Wound & bleeding signs
  if (answers.unusualDischargeOrBleeding) {
    const notesLower = answers.freeTextNotes.toLowerCase();
    if (/heavy|uncontrolled|soak|bright red|pus/.test(notesLower)) {
      redReasons.push('Unusual heavy bleeding or pus-like discharge reported around wound');
    } else {
      yellowReasons.push('Unusual wound discharge or bleeding reported');
    }
  }
  if (answers.woundRedness && answers.hasSwelling) {
    yellowReasons.push('Combined wound redness and swelling require clinician review');
  } else if (answers.woundRedness) {
    yellowReasons.push('Redness reported around the surgical wound');
  } else if (answers.hasSwelling) {
    yellowReasons.push('Swelling reported near the surgical site');
  }

  if (!answers.takingMedicines) {
    yellowReasons.push('Missed or unable to take prescribed medicines');
  }
  if (answers.appetite === 'poor' && answers.sleepQuality === 'poor') {
    yellowReasons.push('Both poor appetite and poor sleep reported');
  }

  if (redReasons.length > 0) {
    return {
      level: 'RED',
      reasons: redReasons.concat(yellowReasons),
      emergencyGuidanceTriggered: immediate.urgent || answers.unusualDischargeOrBleeding && /uncontrolled|heavy/.test(answers.freeTextNotes.toLowerCase()),
      recommendedAction: immediate.urgent
        ? 'Seek emergency medical care immediately or call your local emergency number now. Do not wait for an app response.'
        : 'Urgent care team review required. Contact your surgeon or emergency services if symptoms worsen.',
    };
  }

  if (yellowReasons.length > 0) {
    return {
      level: 'YELLOW',
      reasons: yellowReasons,
      emergencyGuidanceTriggered: false,
      recommendedAction:
        'Share these findings with your care team today for review. Continue prescribed care unless your doctor advises changes.',
    };
  }

  return {
    level: 'GREEN',
    reasons: ['No concerning warning signs reported during this check-in'],
    emergencyGuidanceTriggered: false,
    recommendedAction:
      'Continue your verified daily recovery plan and complete your next scheduled check-in.',
  };
}

/**
 * Evaluates patient non-response status without assuming silence means an emergency.
 */
export function detectNonResponseStatus(params: {
  lastSuccessfulCheckInAt?: string;
  nowIso: string;
  firstReminderHours?: number;
  secondReminderHours?: number;
  escalationHours?: number;
}): {
  stage: NonResponseStage;
  hoursSinceLastCheckIn: number;
  label: string;
  description: string;
} {
  const firstH = params.firstReminderHours ?? 26;
  const secondH = params.secondReminderHours ?? 32;
  const escH = params.escalationHours ?? 40;

  if (!params.lastSuccessfulCheckInAt) {
    return {
      stage: 'reminder_1',
      hoursSinceLastCheckIn: 0,
      label: 'Unconfirmed status · Awaiting first check-in',
      description: 'No completed daily check-in recorded yet. A gentle reminder is scheduled.',
    };
  }

  const diffMs = Math.max(
    0,
    new Date(params.nowIso).getTime() - new Date(params.lastSuccessfulCheckInAt).getTime()
  );
  const hours = Math.round((diffMs / (1000 * 60 * 60)) * 10) / 10;

  if (hours >= escH) {
    return {
      stage: 'escalated_to_care_team',
      hoursSinceLastCheckIn: hours,
      label: 'Unconfirmed status · Care team follow-up needed',
      description: `No check-in received for ${hours} hours after two reminders. Silence does not confirm an emergency, but care team protocol advises a phone check.`,
    };
  }
  if (hours >= secondH) {
    return {
      stage: 'reminder_2',
      hoursSinceLastCheckIn: hours,
      label: 'Unconfirmed status · Second reminder sent',
      description: `No check-in received for ${hours} hours. Second friendly reminder dispatched.`,
    };
  }
  if (hours >= firstH) {
    return {
      stage: 'reminder_1',
      hoursSinceLastCheckIn: hours,
      label: 'Unconfirmed status · First reminder sent',
      description: `Scheduled check-in overdue (${hours} hours since last response). First reminder sent.`,
    };
  }

  return {
    stage: 'ok',
    hoursSinceLastCheckIn: hours,
    label: 'Responding normally',
    description: `Last check-in completed ${hours} hours ago.`,
  };
}

/**
 * Rule-based multi-condition conflict checker supplementing Gemini AI analysis.
 * Flags medication duplicates/missing dosages, contradictory diets, and incompatible activities.
 */
export function detectClinicalConflicts(input: ConflictDetectionInput): DetectedConflict[] {
  const conflicts: DetectedConflict[] = [];

  // 1. Check duplicate or missing medication details
  const seenBaseNames = new Map<string, typeof input.medications[number]>();
  for (const med of input.medications) {
    const normalizedName = med.name.trim().toLowerCase().split(/\s+/)[0];
    if (!med.dosage || med.unclear || /unclear|unknown|verify|\?/i.test(med.dosage)) {
      conflicts.push({
        category: 'missing_info',
        title: `Unclear dosage for ${med.name}`,
        description: `The extracted record for ${med.name} is missing a clear dosage or marked uncertain.`,
        conflictingSources: [med.sourceCondition ?? 'Discharge summary'],
        clarificationRequest: `Please verify the exact dosage and timing for ${med.name} before activating this schedule.`,
        severity: 'high',
        blocksPlanActivation: true,
      });
    }

    if (seenBaseNames.has(normalizedName)) {
      const prev = seenBaseNames.get(normalizedName)!;
      conflicts.push({
        category: 'medication',
        title: `Duplicate or overlapping medication: ${med.name}`,
        description: `${med.name} appears in instructions from both ${prev.sourceCondition ?? 'primary discharge'} and ${med.sourceCondition ?? 'secondary guidance'}.`,
        conflictingSources: [
          prev.sourceCondition ?? 'Primary instruction',
          med.sourceCondition ?? 'Secondary instruction',
        ],
        clarificationRequest: `Confirm whether these ${med.name} entries should be combined or replaced to prevent double dosing.`,
        severity: 'high',
        blocksPlanActivation: true,
      });
    } else {
      seenBaseNames.set(normalizedName, med);
    }

    // Simple known class overlap check (NSAID vs blood thinner)
    if (/ibuprofen|naproxen|diclofenac/i.test(med.name)) {
      const hasAnticoag = input.medications.some((m) =>
        /aspirin|warfarin|clopidogrel|apixaban|rivaroxaban/i.test(m.name)
      );
      if (hasAnticoag) {
        conflicts.push({
          category: 'medication',
          title: `Potential pain-reliever & blood-thinner overlap (${med.name})`,
          description: `${med.name} is listed alongside an antiplatelet or blood-thinning medication. Combining them requires clinician verification.`,
          conflictingSources: input.conditions.length > 0 ? input.conditions : ['Multiple discharge lists'],
          clarificationRequest: `Confirm whether ${med.name} should be removed or substituted given the prescribed blood thinner.`,
          severity: 'high',
          blocksPlanActivation: true,
        });
      }
    }
  }

  // 2. Diet contradictions (e.g., high-protein/high-calorie sweet shakes vs diabetic low-sugar)
  const dietJoined = input.dietRecommendations.join(' | ').toLowerCase();
  if (/fruit juice|sweet|sugar|honey|glucose/i.test(dietJoined) && (/low[- ]sugar|diabetic|avoid sugar|diabetes/i.test(dietJoined) || input.conditions.some((c) => /diabetes/i.test(c)))) {
    conflicts.push({
      category: 'diet',
      title: 'Contradictory sugar / liquid calorie diet guidance',
      description: 'Post-surgery instructions recommend sweet drinks/juices while Diabetes management calls for low-sugar, glycemic-controlled meals.',
      conflictingSources: ['Post-surgery diet sheet', 'Diabetes management plan'],
      clarificationRequest: 'Specify diabetic-safe hydration and calorie alternatives for this patient.',
      severity: 'moderate',
      blocksPlanActivation: true,
    });
  }
  if (/high[- ]salt|salted broth|electrolyte|pickle/i.test(dietJoined) && (/low[- ]sodium|low[- ]salt|restrict salt/i.test(dietJoined) || input.conditions.some((c) => /hypertension|blood pressure|cardiac/i.test(c)))) {
    conflicts.push({
      category: 'diet',
      title: 'Sodium restriction conflict across care plans',
      description: 'Recovery broth/electrolyte instructions mention added salt, conflicting with low-sodium blood pressure guidance.',
      conflictingSources: ['Post-surgery diet sheet', 'Hypertension / Cardiac plan'],
      clarificationRequest: 'Clarify daily sodium ceiling and approve low-sodium hydration options.',
      severity: 'moderate',
      blocksPlanActivation: true,
    });
  }

  // 3. Activity contradictions
  const actJoined = input.activityRestrictions.join(' | ').toLowerCase();
  if (/bed rest|avoid walking|no walking/i.test(actJoined) && /walk .*minutes|daily walk|brisk walk|stair/i.test(actJoined)) {
    conflicts.push({
      category: 'activity',
      title: 'Incompatible mobility and rest instructions',
      description: 'One instruction limits activity to bed rest while another encourages scheduled walking.',
      conflictingSources: input.conditions.length > 0 ? input.conditions : ['Surgery instructions', 'Secondary specialist note'],
      clarificationRequest: 'Specify permitted daily walking duration and safe movement limits.',
      severity: 'high',
      blocksPlanActivation: true,
    });
  }

  return conflicts;
}

export function calculateRecoveryDay(surgeryDateIso: string, nowIso: string): number {
  const start = new Date(surgeryDateIso);
  const now = new Date(nowIso);
  const startMidnight = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate());
  const nowMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const diffDays = Math.floor((nowMidnight - startMidnight) / (1000 * 60 * 60 * 24));
  return Math.max(1, diffDays + 1);
}

export function calculateAdherenceAndProgress(params: {
  tasks: DailyTask[];
  checkIns: DailyCheckIn[];
  recoveryDay: number;
  recoveryDurationDays: number;
}) {
  const totalTasks = params.tasks.length;
  const completedTasksCount = params.tasks.filter((t) => t.status === 'completed').length;
  const missedTasksCount = params.tasks.filter((t) => t.status === 'missed' || t.status === 'skipped').length;
  const pendingTasksCount = params.tasks.filter((t) => t.status === 'pending' || t.status === 'snoozed').length;

  const medTasks = params.tasks.filter((t) => t.category === 'medication');
  const medCompleted = medTasks.filter((t) => t.status === 'completed').length;

  const medicationAdherencePct =
    medTasks.length > 0 ? Math.round((medCompleted / medTasks.length) * 100) : 100;
  const taskCompletionPct =
    totalTasks > 0 ? Math.round((completedTasksCount / totalTasks) * 100) : 0;

  const uniqueCheckInDays = new Set(params.checkIns.map((c) => c.recoveryDay)).size;
  const checkInCompletionPct = Math.min(
    100,
    Math.round((uniqueCheckInDays / Math.max(1, params.recoveryDay)) * 100)
  );

  const timeProgress = Math.min(
    100,
    Math.round((params.recoveryDay / Math.max(1, params.recoveryDurationDays)) * 100)
  );
  // Weighted blend favoring actual completed tasks alongside post-op timeline
  const progressPct = Math.min(100, Math.round(timeProgress * 0.4 + taskCompletionPct * 0.6));

  return {
    progressPct,
    medicationAdherencePct,
    taskCompletionPct,
    checkInCompletionPct,
    missedTasksCount,
    completedTasksCount,
    pendingTasksCount,
  };
}

export function buildDailyScheduleFromExtraction(params: {
  patientId: string;
  planId: string;
  recoveryDay: number;
  scheduledDate: string;
  extracted: ExtractedDischargeData;
}): DailyTask[] {
  const tasks: DailyTask[] = [];
  let idx = 1;

  const addTask = (
    scheduledTime: string,
    category: DailyTask['category'],
    title: string,
    description: string
  ) => {
    tasks.push({
      id: `task-${params.planId}-${idx++}`,
      patientId: params.patientId,
      planId: params.planId,
      recoveryDay: params.recoveryDay,
      scheduledDate: params.scheduledDate,
      scheduledTime,
      category,
      title,
      description,
      status: 'pending',
    });
  };

  for (const med of params.extracted.medications) {
    const times = med.timing && med.timing.length > 0 ? med.timing : ['TBD'];
    for (const time of times) {
      addTask(
        time,
        'medication',
        `Take ${med.name} (${med.dosage || 'dosage needs verification'})`,
        `${med.frequency}${time === 'TBD' ? ' · Timing needs doctor confirmation' : ''}. ${med.instructions}`.trim()
      );
    }
  }

  if (params.extracted.dietRecommendations.length > 0) {
    addTask('09:00', 'diet', 'Follow morning diet guidance', params.extracted.dietRecommendations[0]);
    if (params.extracted.dietRecommendations[1]) {
      addTask('12:30', 'diet', 'Midday meal reminder', params.extracted.dietRecommendations[1]);
    }
  }

  if (params.extracted.woundCareInstructions.length > 0) {
    addTask('10:00', 'wound_care', 'Complete wound care routine', params.extracted.woundCareInstructions.join(' '));
  }

  if (params.extracted.activityRestrictions.length > 0) {
    addTask('16:00', 'activity', 'Permitted physical activity', params.extracted.activityRestrictions.join(' '));
  }

  addTask(
    '21:00',
    'check_in',
    'Daily health check-in',
    'Answer a few short questions about pain, fever, and wound comfort.'
  );

  return tasks.sort((a, b) => {
    if (a.scheduledTime === 'TBD' && b.scheduledTime === 'TBD') return 0;
    if (a.scheduledTime === 'TBD') return 1;
    if (b.scheduledTime === 'TBD') return -1;
    return a.scheduledTime.localeCompare(b.scheduledTime);
  });
}
