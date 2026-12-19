import { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Mic,
  MicOff,
  PhoneCall,
  ShieldAlert,
  Volume2,
} from 'lucide-react';
import type {
  DailyCheckIn,
  SupportedLanguage,
  SymptomAnswers,
} from '../../types/clinical';
import {
  getLanguageInfo,
  SUPPORTED_LANGUAGES,
  type RiskClassificationResult,
} from '../../utils/clinicalRules';
import { apiRequest } from '../../lib/api';

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

const QUESTIONS = [
  {
    key: 'painLevel',
    prompt: 'How is your pain today on a scale from 0 (no pain) to 10 (severe pain)?',
  },
  {
    key: 'fever',
    prompt: 'Do you have a fever today? If you measured your temperature, please enter it in °C.',
  },
  {
    key: 'hasSwelling',
    prompt: 'Have you noticed any new or worsening swelling around your surgical area?',
  },
  {
    key: 'woundRedness',
    prompt: 'Is there any spreading redness around the surgical wound?',
  },
  {
    key: 'unusualDischargeOrBleeding',
    prompt: 'Is there any unusual fluid, pus, or bleeding from the wound?',
  },
  {
    key: 'appetite',
    prompt: 'How is your appetite today?',
  },
  {
    key: 'sleepQuality',
    prompt: 'How did you sleep last night?',
  },
  {
    key: 'emergency',
    prompt:
      'Are you having difficulty breathing, chest pain, fainting, or sudden confusion right now?',
  },
  {
    key: 'takingMedicines',
    prompt: 'Have you been able to take your prescribed medicines on schedule?',
  },
  {
    key: 'freeTextNotes',
    prompt: 'Is there anything else unusual or uncomfortable you want your care team to know?',
  },
] as const;

export function DailyCheckInView({
  patientId,
  language,
  onLanguageChange,
  onSubmitted,
}: {
  patientId: string;
  language: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  onSubmitted: () => void;
}) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<SymptomAnswers>({
    painLevel: 2,
    hasFever: false,
    temperatureC: undefined,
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
  });
  const [tempInput, setTempInput] = useState('');
  const [listening, setListening] = useState(false);
  const [aiPromptText, setAiPromptText] = useState<string | null>(null);
  const [loadingPrompt, setLoadingPrompt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    checkIn: DailyCheckIn;
    triage: RiskClassificationResult;
    aiPatientMessage?: string;
    aiError?: string;
  } | null>(null);

  const currentQuestion = QUESTIONS[step];
  const langMeta = getLanguageInfo(language);

  function speakText(text: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = langMeta.speechLocale;
    utter.rate = 0.92;
    window.speechSynthesis.speak(utter);
  }

  function startVoiceInput() {
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const Rec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Rec) {
      setError('Voice input is not supported in this browser. Please type your response.');
      return;
    }
    setError(null);
    const recognition = new Rec();
    recognition.lang = langMeta.speechLocale;
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    setListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (currentQuestion.key === 'freeTextNotes') {
        setAnswers((prev) => ({
          ...prev,
          freeTextNotes: `${prev.freeTextNotes} ${transcript}`.trim(),
        }));
      } else {
        const lower = transcript.toLowerCase();
        if (currentQuestion.key === 'painLevel') {
          const num = parseInt(transcript.match(/\d+/)?.[0] ?? '', 10);
          if (!Number.isNaN(num) && num >= 0 && num <= 10) {
            setAnswers((prev) => ({ ...prev, painLevel: num }));
          }
        } else if (currentQuestion.key === 'fever') {
          if (/yes|fever|warm|hot/.test(lower)) setAnswers((prev) => ({ ...prev, hasFever: true }));
          if (/no|normal/.test(lower)) setAnswers((prev) => ({ ...prev, hasFever: false }));
        } else if (currentQuestion.key === 'hasSwelling') {
          setAnswers((prev) => ({ ...prev, hasSwelling: /yes|swelling|swollen/.test(lower) }));
        } else if (currentQuestion.key === 'woundRedness') {
          setAnswers((prev) => ({ ...prev, woundRedness: /yes|red/.test(lower) }));
        } else if (currentQuestion.key === 'unusualDischargeOrBleeding') {
          setAnswers((prev) => ({
            ...prev,
            unusualDischargeOrBleeding: /yes|pus|blood|bleed|discharge/.test(lower),
          }));
        } else if (currentQuestion.key === 'takingMedicines') {
          setAnswers((prev) => ({ ...prev, takingMedicines: !/no|missed|skip/.test(lower) }));
        } else {
          setAnswers((prev) => ({
            ...prev,
            freeTextNotes: `${prev.freeTextNotes} ${transcript}`.trim(),
          }));
        }
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  }

  async function refreshLocalizedPrompt(nextIndex: number, targetLang: SupportedLanguage) {
    if (targetLang === 'en') {
      setAiPromptText(null);
      return;
    }
    setLoadingPrompt(true);
    try {
      const res = await apiRequest<{ promptText: string }>('/api/ai/checkin-prompt', {
        method: 'POST',
        body: JSON.stringify({
          language: targetLang,
          questionIndex: nextIndex,
          baseQuestion: QUESTIONS[nextIndex].prompt,
          previousAnswerSummary: `Pain=${answers.painLevel}/10, fever=${answers.hasFever}`,
        }),
      });
      setAiPromptText(res.promptText);
    } catch {
      setAiPromptText(null);
    } finally {
      setLoadingPrompt(false);
    }
  }

  async function handleNext() {
    if (step < QUESTIONS.length - 1) {
      const next = step + 1;
      setStep(next);
      setAiPromptText(null);
      if (language !== 'en') {
        void refreshLocalizedPrompt(next, language);
      }
    }
  }

  async function handleSubmit() {
    setError(null);
    setSubmitting(true);
    const parsedTemp = tempInput.trim() ? Number(tempInput.trim()) : undefined;
    const finalAnswers: SymptomAnswers = {
      ...answers,
      temperatureC:
        typeof parsedTemp === 'number' && !Number.isNaN(parsedTemp) ? parsedTemp : undefined,
    };
    try {
      const res = await apiRequest<{
        checkIn: DailyCheckIn;
        triage: RiskClassificationResult;
        aiPatientMessage?: string;
        aiError?: string;
      }>(`/api/patients/${patientId}/check-ins`, {
        method: 'POST',
        body: JSON.stringify({ language, answers: finalAnswers }),
      });
      setResult(res);
      onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save your check-in.');
    } finally {
      setSubmitting(false);
    }
  }

  const emergencySelected =
    answers.chestPain || answers.difficultyBreathing || answers.faintingOrConfusion;

  if (result) {
    const isRed = result.triage.level === 'RED';
    const isYellow = result.triage.level === 'YELLOW';
    return (
      <div className="max-w-2xl mx-auto space-y-5">
        <div
          className={`rounded-xl border p-6 ${
            isRed
              ? 'border-red-300 bg-red-50'
              : isYellow
                ? 'border-amber-300 bg-amber-50'
                : 'border-teal-200 bg-teal-50/70'
          }`}
        >
          <div className="flex items-start gap-3">
            {isRed ? (
              <ShieldAlert className="h-6 w-6 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            ) : isYellow ? (
              <AlertTriangle className="h-6 w-6 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-6 w-6 text-teal-700 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-2 flex-1">
              <h2 className="text-lg font-bold text-slate-900">
                {isRed
                  ? 'RED · Urgent Review Needed'
                  : isYellow
                    ? 'YELLOW · Care Team Attention Advised'
                    : 'GREEN · Normal Monitoring'}
              </h2>
              <p className="text-sm text-slate-800 leading-relaxed">
                {result.triage.recommendedAction}
              </p>
              {result.aiPatientMessage && (
                <p className="text-sm text-slate-700 bg-white/80 rounded-lg border border-slate-200 p-3 mt-2">
                  {result.aiPatientMessage}
                </p>
              )}
              {result.aiError && (
                <p className="text-xs text-slate-600">
                  Safety rule triage completed immediately. AI narrative unavailable: {result.aiError}
                </p>
              )}
              <ul className="list-disc list-inside text-xs text-slate-700 space-y-1 pt-1">
                {result.triage.reasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
              <p className="text-xs text-slate-500 pt-2">
                Important: This risk classification supports monitoring and is not a medical diagnosis.
              </p>
            </div>
          </div>

          {isRed && result.triage.emergencyGuidanceTriggered && (
            <div className="mt-4 rounded-lg border border-red-300 bg-white p-4 flex items-center gap-3 text-red-900">
              <PhoneCall className="h-5 w-5 shrink-0" aria-hidden="true" />
              <div className="text-sm">
                <strong>Seek emergency care immediately</strong> (call 108 / 112 or your local
                emergency number). Do not wait for a doctor to reply in this app.
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            setResult(null);
            setStep(0);
          }}
          className="px-4 py-2.5 text-sm font-semibold text-sky-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
        >
          Start another check-in
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Daily Health Check-in</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            One simple question at a time · Question {step + 1} of {QUESTIONS.length}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="checkin-lang" className="text-xs font-medium text-slate-600">
            Language
          </label>
          <select
            id="checkin-lang"
            value={language}
            onChange={(e) => {
              const lang = e.target.value as SupportedLanguage;
              onLanguageChange(lang);
              void refreshLocalizedPrompt(step, lang);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-600"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label} ({l.nativeLabel})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Emergency immediate warning banner if user toggles red flags */}
      {emergencySelected && (
        <div
          role="alert"
          className="rounded-xl border border-red-300 bg-red-50 p-4 flex items-start gap-3 text-red-900"
        >
          <PhoneCall className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-sm">
            <strong>Immediate emergency guidance:</strong> Because you selected chest pain,
            difficulty breathing, or fainting/confusion, please seek emergency medical care right
            now (108 / 112 or your local emergency number). Do not wait for this check-in to be
            reviewed.
          </div>
        </div>
      )}

      {/* Progress bar */}
      <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
        <div
          className="h-full bg-teal-600 transition-all duration-200"
          style={{ width: `${((step + 1) / QUESTIONS.length) * 100}%` }}
        />
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <p className="text-lg font-semibold text-slate-900 leading-snug">
            {loadingPrompt ? 'Translating question...' : aiPromptText || currentQuestion.prompt}
          </p>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => speakText(aiPromptText || currentQuestion.prompt)}
              aria-label="Read question aloud"
              className="p-2.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-sky-700"
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={startVoiceInput}
              aria-label={listening ? 'Stop listening' : 'Answer using voice'}
              className={`p-2.5 rounded-lg border transition-colors ${
                listening
                  ? 'border-red-300 bg-red-50 text-red-700'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-teal-700'
              }`}
            >
              {listening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {/* Question Inputs */}
        {currentQuestion.key === 'painLevel' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>0 · No pain</span>
              <span className="text-xl font-bold font-mono tabular-nums text-sky-800">
                {answers.painLevel} / 10
              </span>
              <span>10 · Severe pain</span>
            </div>
            <div className="grid grid-cols-11 gap-1.5">
              {Array.from({ length: 11 }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setAnswers((p) => ({ ...p, painLevel: i }))}
                  className={`py-2.5 rounded-lg text-sm font-mono tabular-nums font-semibold border transition-colors ${
                    answers.painLevel === i
                      ? i >= 8
                        ? 'bg-red-700 text-white border-red-700'
                        : i >= 5
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {i}
                </button>
              ))}
            </div>
          </div>
        )}

        {currentQuestion.key === 'fever' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setAnswers((p) => ({ ...p, hasFever: false }))}
                className={`py-3 px-4 rounded-lg border text-sm font-semibold ${
                  !answers.hasFever
                    ? 'border-teal-600 bg-teal-50 text-teal-900'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                No fever
              </button>
              <button
                type="button"
                onClick={() => setAnswers((p) => ({ ...p, hasFever: true }))}
                className={`py-3 px-4 rounded-lg border text-sm font-semibold ${
                  answers.hasFever
                    ? 'border-amber-600 bg-amber-50 text-amber-900'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Yes, feel feverish
              </button>
            </div>
            <div>
              <label htmlFor="temp-c" className="block text-xs font-medium text-slate-600 mb-1">
                Optional temperature in °C (e.g. 37.2 or 38.6)
              </label>
              <input
                id="temp-c"
                type="number"
                step="0.1"
                min="34"
                max="43"
                value={tempInput}
                onChange={(e) => setTempInput(e.target.value)}
                placeholder="36.8"
                className="w-40 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          </div>
        )}

        {(currentQuestion.key === 'hasSwelling' ||
          currentQuestion.key === 'woundRedness' ||
          currentQuestion.key === 'unusualDischargeOrBleeding' ||
          currentQuestion.key === 'takingMedicines') && (
          <div className="grid grid-cols-2 gap-3">
            {currentQuestion.key === 'takingMedicines' ? (
              <>
                <button
                  type="button"
                  onClick={() => setAnswers((p) => ({ ...p, takingMedicines: true }))}
                  className={`py-3 px-4 rounded-lg border text-sm font-semibold ${
                    answers.takingMedicines
                      ? 'border-teal-600 bg-teal-50 text-teal-900'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Yes, taking as prescribed
                </button>
                <button
                  type="button"
                  onClick={() => setAnswers((p) => ({ ...p, takingMedicines: false }))}
                  className={`py-3 px-4 rounded-lg border text-sm font-semibold ${
                    !answers.takingMedicines
                      ? 'border-amber-600 bg-amber-50 text-amber-900'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  No, missed or unable
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setAnswers((p) => ({ ...p, [currentQuestion.key]: false }))
                  }
                  className={`py-3 px-4 rounded-lg border text-sm font-semibold ${
                    !answers[currentQuestion.key]
                      ? 'border-teal-600 bg-teal-50 text-teal-900'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  No
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setAnswers((p) => ({ ...p, [currentQuestion.key]: true }))
                  }
                  className={`py-3 px-4 rounded-lg border text-sm font-semibold ${
                    answers[currentQuestion.key]
                      ? 'border-amber-600 bg-amber-50 text-amber-900'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Yes
                </button>
              </>
            )}
          </div>
        )}

        {(currentQuestion.key === 'appetite' || currentQuestion.key === 'sleepQuality') && (
          <div className="grid grid-cols-3 gap-3">
            {(['good', 'fair', 'poor'] as const).map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setAnswers((p) => ({ ...p, [currentQuestion.key]: opt }))}
                className={`py-3 px-4 rounded-lg border text-sm font-semibold capitalize ${
                  answers[currentQuestion.key] === opt
                    ? opt === 'poor'
                      ? 'border-amber-600 bg-amber-50 text-amber-900'
                      : 'border-teal-600 bg-teal-50 text-teal-900'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {opt}
              </button>
            ))}
          </div>
        )}

        {currentQuestion.key === 'emergency' && (
          <div className="space-y-3">
            {[
              { field: 'difficultyBreathing' as const, label: 'Difficulty breathing or shortness of breath' },
              { field: 'chestPain' as const, label: 'Chest pain or pressure' },
              { field: 'faintingOrConfusion' as const, label: 'Fainting, dizziness, or sudden confusion' },
            ].map((item) => (
              <label
                key={item.field}
                className={`flex items-center gap-3 p-3.5 rounded-lg border cursor-pointer ${
                  answers[item.field] ? 'border-red-400 bg-red-50' : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={answers[item.field]}
                  onChange={(e) =>
                    setAnswers((p) => ({ ...p, [item.field]: e.target.checked }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-red-700 focus:ring-red-600"
                />
                <span className="text-sm font-medium text-slate-900">{item.label}</span>
              </label>
            ))}
            <p className="text-xs text-slate-500">Leave unchecked if none apply right now.</p>
          </div>
        )}

        {currentQuestion.key === 'freeTextNotes' && (
          <div>
            <label htmlFor="checkin-notes" className="block text-xs font-medium text-slate-600 mb-1.5">
              Type or tap the microphone button to describe any symptom or question
            </label>
            <textarea
              id="checkin-notes"
              rows={4}
              value={answers.freeTextNotes}
              onChange={(e) => setAnswers((p) => ({ ...p, freeTextNotes: e.target.value }))}
              placeholder="Example: Slight tightness after walking this afternoon..."
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>
        )}

        {/* Navigation Controls */}
        <div className="flex items-center justify-between pt-3 border-t border-slate-100">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => {
              setStep((s) => Math.max(0, s - 1));
              setAiPromptText(null);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Previous
          </button>

          {step < QUESTIONS.length - 1 ? (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
            >
              Next question
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
            >
              {submitting ? 'Analyzing safely...' : 'Submit Check-in'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
