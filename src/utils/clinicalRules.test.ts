import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateAdherenceAndProgress,
  calculateRecoveryDay,
  classifySymptomRisk,
  detectClinicalConflicts,
  detectNonResponseStatus,
  buildDailyScheduleFromExtraction,
} from './clinicalRules';
import type { DailyCheckIn, DailyTask, SymptomAnswers } from '../types/clinical';

const baselineHealthy: SymptomAnswers = {
  painLevel: 2,
  hasFever: false,
  temperatureC: 36.7,
  hasSwelling: false,
  woundRedness: false,
  unusualDischargeOrBleeding: false,
  appetite: 'good',
  sleepQuality: 'good',
  difficultyBreathing: false,
  chestPain: false,
  faintingOrConfusion: false,
  takingMedicines: true,
  freeTextNotes: '',
};

test('classifySymptomRisk returns GREEN for normal post-op check-in', () => {
  const result = classifySymptomRisk(baselineHealthy, [], 'Knee Replacement', 3);
  assert.equal(result.level, 'GREEN');
  assert.equal(result.emergencyGuidanceTriggered, false);
});

test('classifySymptomRisk returns RED immediately for chest pain or breathing difficulty', () => {
  const chestRes = classifySymptomRisk(
    { ...baselineHealthy, chestPain: true },
    [],
    'Cardiac Bypass',
    5
  );
  assert.equal(chestRes.level, 'RED');
  assert.equal(chestRes.emergencyGuidanceTriggered, true);
  assert.match(chestRes.recommendedAction, /emergency/i);

  const breathRes = classifySymptomRisk(
    { ...baselineHealthy, freeTextNotes: 'I suddenly cannot breathe well tonight' },
    [],
    'Appendectomy',
    4
  );
  assert.equal(breathRes.level, 'RED');
  assert.equal(breathRes.emergencyGuidanceTriggered, true);
});

test('classifySymptomRisk flags escalating pain and high fever as RED', () => {
  const prevCheckIn: DailyCheckIn = {
    id: 'ci-prev',
    patientId: 'p1',
    recoveryDay: 3,
    timestamp: '2026-12-18T10:00:00Z',
    language: 'en',
    answers: { ...baselineHealthy, painLevel: 4 },
    riskClassification: 'GREEN',
    riskReasons: [],
    recommendedAction: 'Continue',
    emergencyGuidanceTriggered: false,
    dataSource: 'patient_reported',
  };

  const result = classifySymptomRisk(
    { ...baselineHealthy, painLevel: 7, hasFever: true, temperatureC: 38.7 },
    [prevCheckIn],
    'Appendectomy',
    4
  );
  assert.equal(result.level, 'RED');
  assert.ok(result.reasons.some((r) => r.includes('High fever')));
  assert.ok(result.reasons.some((r) => r.includes('Rapidly increasing pain')));
});

test('classifySymptomRisk returns YELLOW for mild wound redness and missed medicines', () => {
  const result = classifySymptomRisk(
    { ...baselineHealthy, woundRedness: true, takingMedicines: false },
    [],
    'Knee Replacement',
    3
  );
  assert.equal(result.level, 'YELLOW');
  assert.equal(result.emergencyGuidanceTriggered, false);
});

test('detectNonResponseStatus escalates silence without calling it a confirmed emergency', () => {
  const ok = detectNonResponseStatus({
    lastSuccessfulCheckInAt: '2026-12-18T20:00:00Z',
    nowIso: '2026-12-19T08:00:00Z',
  });
  assert.equal(ok.stage, 'ok');

  const esc = detectNonResponseStatus({
    lastSuccessfulCheckInAt: '2026-12-17T06:00:00Z',
    nowIso: '2026-12-19T06:00:00Z',
  });
  assert.equal(esc.stage, 'escalated_to_care_team');
  assert.match(esc.label, /Unconfirmed status/i);
  assert.match(esc.description, /does not confirm an emergency/i);
});

test('detectClinicalConflicts flags duplicate meds, NSAID+blood thinner overlap, and diet conflicts', () => {
  const conflicts = detectClinicalConflicts({
    conditions: ['Diabetes', 'Hypertension'],
    medications: [
      { name: 'Aspirin 75mg', dosage: '75 mg', timing: ['08:00'], sourceCondition: 'Cardiac plan' },
      { name: 'Ibuprofen', dosage: 'unclear', timing: ['12:00'], sourceCondition: 'Pain note', unclear: true },
      { name: 'Aspirin Low Dose', dosage: '75 mg', timing: ['20:00'], sourceCondition: 'Discharge sheet' },
    ],
    dietRecommendations: ['Drink sweet fruit juice regularly', 'Follow low-sugar diabetic diet'],
    activityRestrictions: ['Strict bed rest for 7 days', 'Take a brisk walk 30 minutes daily'],
  });

  assert.ok(conflicts.some((c) => c.category === 'missing_info'));
  assert.ok(conflicts.some((c) => c.category === 'medication'));
  assert.ok(conflicts.some((c) => c.category === 'diet'));
  assert.ok(conflicts.some((c) => c.category === 'activity'));
  assert.ok(conflicts.every((c) => c.blocksPlanActivation));
});

test('calculateAdherenceAndProgress and buildDailyScheduleFromExtraction produce valid metrics and sorted tasks', () => {
  const tasks: DailyTask[] = [
    {
      id: 't1',
      patientId: 'p1',
      planId: 'pl1',
      recoveryDay: 3,
      scheduledDate: '2026-12-19',
      scheduledTime: '08:00',
      category: 'medication',
      title: 'Morning pill',
      description: 'Take after breakfast',
      status: 'completed',
    },
    {
      id: 't2',
      patientId: 'p1',
      planId: 'pl1',
      recoveryDay: 3,
      scheduledDate: '2026-12-19',
      scheduledTime: '20:00',
      category: 'medication',
      title: 'Evening pill',
      description: 'Take after dinner',
      status: 'pending',
    },
  ];

  const metrics = calculateAdherenceAndProgress({
    tasks,
    checkIns: [],
    recoveryDay: calculateRecoveryDay('2026-12-17', '2026-12-19'),
    recoveryDurationDays: 14,
  });

  assert.equal(metrics.medicationAdherencePct, 50);
  assert.equal(metrics.completedTasksCount, 1);
  assert.equal(metrics.pendingTasksCount, 1);

  const built = buildDailyScheduleFromExtraction({
    patientId: 'p1',
    planId: 'pl-new',
    recoveryDay: 1,
    scheduledDate: '2026-12-19',
    extracted: {
      medications: [
        {
          name: 'Paracetamol',
          dosage: '500 mg',
          frequency: 'Twice daily',
          timing: ['08:00', '20:00'],
          durationDays: 5,
          instructions: 'Take after food',
          unclear: false,
        },
      ],
      woundCareInstructions: ['Keep dressing dry'],
      activityRestrictions: ['Short hallway walks'],
      dietRecommendations: ['Warm light breakfast', 'Soft lunch'],
      followUpDates: [],
      emergencyWarningSigns: ['High fever'],
      unclearItems: [],
      potentialConflicts: [],
      sourceSummary: 'Test summary',
    },
  });

  assert.ok(built.length >= 6);
  assert.equal(built[0].scheduledTime, '08:00');
  assert.equal(built[built.length - 1].scheduledTime, '21:00');
});

test('buildDailyScheduleFromExtraction marks missing medication timing as TBD instead of inventing a time', () => {
  const built = buildDailyScheduleFromExtraction({
    patientId: 'p1',
    planId: 'pl-unclear',
    recoveryDay: 1,
    scheduledDate: '2026-12-19',
    extracted: {
      medications: [
        {
          name: 'Amoxicillin',
          dosage: 'Unclear',
          frequency: 'As directed',
          timing: [],
          durationDays: null,
          instructions: 'Confirm dose and schedule with doctor.',
          unclear: true,
        },
      ],
      woundCareInstructions: [],
      activityRestrictions: [],
      dietRecommendations: [],
      followUpDates: [],
      emergencyWarningSigns: [],
      unclearItems: ['Amoxicillin dosage and timing missing'],
      potentialConflicts: [],
      sourceSummary: 'Unclear medication note',
    },
  });

  const medTask = built.find((t) => t.category === 'medication');
  assert.ok(medTask);
  assert.equal(medTask.scheduledTime, 'TBD');
  assert.match(medTask.description, /Timing needs doctor confirmation/i);
  assert.equal(built[built.length - 1].scheduledTime, 'TBD');
});
