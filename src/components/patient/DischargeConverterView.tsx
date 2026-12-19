import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FileUp,
  Languages,
  ShieldAlert,
  Upload,
} from 'lucide-react';
import type {
  ExtractedDischargeData,
  PatientFullBundle,
  SupportedLanguage,
} from '../../types/clinical';
import { SUPPORTED_LANGUAGES } from '../../utils/clinicalRules';
import { apiRequest } from '../../lib/api';

export function DischargeConverterView({
  bundle,
  language,
  onLanguageChange,
  onPlanExtracted,
}: {
  bundle: PatientFullBundle;
  language: SupportedLanguage;
  onLanguageChange: (lang: SupportedLanguage) => void;
  onPlanExtracted: () => void;
}) {
  const [rawText, setRawText] = useState('');
  const [conditionLabel, setConditionLabel] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extractedResult, setExtractedResult] = useState<{
    extracted: ExtractedDischargeData;
    conflictsCount: number;
    planStatus: string;
  } | null>(null);

  const [translating, setTranslating] = useState(false);
  const [translatedInstructions, setTranslatedInstructions] = useState<{
    woundCare: string[];
    activity: string[];
    diet: string[];
  } | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);

  const activePlan = bundle.activePlan;

  async function handleExtract(e: React.FormEvent) {
    e.preventDefault();
    if (!rawText.trim() && !selectedFile) {
      setError('Upload a PDF/image/text document or paste discharge instructions below.');
      return;
    }
    setError(null);
    setExtracting(true);
    try {
      const formData = new FormData();
      if (rawText.trim()) formData.append('rawText', rawText.trim());
      if (conditionLabel.trim()) formData.append('conditionLabel', conditionLabel.trim());
      if (selectedFile) formData.append('document', selectedFile);

      const res = await apiRequest<{
        extracted: ExtractedDischargeData;
        conflictsDetected: unknown[];
        plan: { status: string };
      }>(`/api/patients/${bundle.patient.id}/discharge/extract`, {
        method: 'POST',
        body: formData,
      });

      setExtractedResult({
        extracted: res.extracted,
        conflictsCount: res.conflictsDetected.length,
        planStatus: res.plan.status,
      });
      setRawText('');
      setSelectedFile(null);
      onPlanExtracted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Extraction failed.');
    } finally {
      setExtracting(false);
    }
  }

  async function handleTranslatePlan() {
    if (!activePlan || language === 'en') {
      setTranslatedInstructions(null);
      return;
    }
    setTranslateError(null);
    setTranslating(true);
    try {
      const woundLen = activePlan.woundCareInstructions.length;
      const actLen = activePlan.activityRestrictions.length;
      const combined = [
        ...activePlan.woundCareInstructions,
        ...activePlan.activityRestrictions,
        ...activePlan.dietRecommendations,
      ];
      const res = await apiRequest<{ translatedItems: string[] }>('/api/ai/translate', {
        method: 'POST',
        body: JSON.stringify({ targetLanguage: language, items: combined }),
      });
      setTranslatedInstructions({
        woundCare: res.translatedItems.slice(0, woundLen),
        activity: res.translatedItems.slice(woundLen, woundLen + actLen),
        diet: res.translatedItems.slice(woundLen + actLen),
      });
    } catch (err) {
      setTranslateError(err instanceof Error ? err.message : 'Translation failed.');
    } finally {
      setTranslating(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Recovery Plan</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Verified instructions from {bundle.doctor?.name ?? 'your care team'} and AI discharge
            instruction converter.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="Select translation language"
            value={language}
            onChange={(e) => {
              onLanguageChange(e.target.value as SupportedLanguage);
              setTranslatedInstructions(null);
            }}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label} ({l.nativeLabel})
              </option>
            ))}
          </select>
          {language !== 'en' && activePlan && (
            <button
              type="button"
              disabled={translating}
              onClick={handleTranslatePlan}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-60"
            >
              <Languages className="h-3.5 w-3.5" aria-hidden="true" />
              {translating ? 'Translating...' : 'Translate Plan'}
            </button>
          )}
        </div>
      </div>

      {translateError && (
        <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {translateError}
        </div>
      )}

      {/* Active Plan Summary */}
      {activePlan ? (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">{activePlan.title}</h2>
              <p className="text-xs text-slate-500 mt-1">
                {activePlan.status === 'verified'
                  ? `Verified by ${activePlan.verifiedByDoctorName ?? 'doctor'}`
                  : activePlan.status === 'conflict_hold'
                    ? 'Paused: Conflicting instructions awaiting clinician resolution'
                    : 'Pending doctor verification'}
              </p>
            </div>
            {activePlan.status === 'verified' ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md px-2.5 py-1">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Verified Active Plan
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                Pending Clinical Review
              </span>
            )}
          </div>

          {activePlan.clarificationNotes.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-1">
              <strong className="block font-semibold">Held for clinician clarification:</strong>
              {activePlan.clarificationNotes.map((note, idx) => (
                <p key={idx} className="text-xs leading-relaxed">
                  {note}
                </p>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">Wound care</h3>
              <ul className="space-y-2 text-sm text-slate-700 leading-relaxed">
                {activePlan.woundCareInstructions.map((item, idx) => (
                  <li key={idx} className="border-b border-slate-100 pb-2 last:border-0">
                    {translatedInstructions?.woundCare[idx] && (
                      <p className="text-teal-900 font-medium mb-1">
                        {translatedInstructions.woundCare[idx]}
                      </p>
                    )}
                    <p className={translatedInstructions ? 'text-xs text-slate-500' : ''}>
                      {item}
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">Activity guidance</h3>
              <ul className="space-y-2 text-sm text-slate-700 leading-relaxed">
                {activePlan.activityRestrictions.map((item, idx) => (
                  <li key={idx} className="border-b border-slate-100 pb-2 last:border-0">
                    {translatedInstructions?.activity[idx] && (
                      <p className="text-teal-900 font-medium mb-1">
                        {translatedInstructions.activity[idx]}
                      </p>
                    )}
                    <p className={translatedInstructions ? 'text-xs text-slate-500' : ''}>
                      {item}
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">Diet &amp; hydration</h3>
              <ul className="space-y-2 text-sm text-slate-700 leading-relaxed">
                {activePlan.dietRecommendations.map((item, idx) => (
                  <li key={idx} className="border-b border-slate-100 pb-2 last:border-0">
                    {translatedInstructions?.diet[idx] && (
                      <p className="text-teal-900 font-medium mb-1">
                        {translatedInstructions.diet[idx]}
                      </p>
                    )}
                    <p className={translatedInstructions ? 'text-xs text-slate-500' : ''}>
                      {item}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="rounded-lg border border-red-200 bg-red-50/70 p-4">
            <div className="flex items-center gap-2 text-red-900 text-sm font-semibold mb-1.5">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              Emergency warning signs
            </div>
            <ul className="list-disc list-inside text-xs text-red-800 space-y-1">
              {activePlan.emergencyWarningSigns.map((sign, i) => (
                <li key={i}>{sign}</li>
              ))}
            </ul>
          </div>
        </section>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
          No active recovery plan yet. Upload your hospital discharge instructions below so your
          doctor can verify and activate your daily schedule.
        </div>
      )}

      {/* AI Discharge Instruction Converter */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex items-start gap-3">
          <FileUp className="h-5 w-5 text-sky-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              AI Discharge Instruction Converter
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Upload a discharge PDF, prescription photo, or paste text. AI organizes medications,
              timing, wound care, diet, follow-ups, and checks for conflicts with your conditions.
              Your doctor must verify the plan before anything becomes active.
            </p>
          </div>
        </div>

        <form onSubmit={handleExtract} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label htmlFor="condition-label" className="block text-xs font-medium text-slate-700 mb-1">
                Document label or condition (optional)
              </label>
              <input
                id="condition-label"
                value={conditionLabel}
                onChange={(e) => setConditionLabel(e.target.value)}
                placeholder="e.g. Diabetes Follow-up Note"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
            <div>
              <label htmlFor="discharge-file" className="block text-xs font-medium text-slate-700 mb-1">
                Upload PDF, PNG, JPEG, WebP, or TXT (max 5 MB)
              </label>
              <input
                id="discharge-file"
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-sky-50 file:text-sky-800 hover:file:bg-sky-100"
              />
            </div>
          </div>

          <div>
            <label htmlFor="discharge-text" className="block text-xs font-medium text-slate-700 mb-1">
              Or paste hospital discharge instructions text
            </label>
            <textarea
              id="discharge-text"
              rows={5}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Example: Take Paracetamol 500 mg twice daily after meals for 5 days at 8:00 AM and 8:00 PM. Keep surgical dressing dry..."
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={extracting}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors disabled:opacity-60"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            {extracting ? 'Extracting with Gemini AI...' : 'Convert to Draft Recovery Plan'}
          </button>
        </form>

        {extractedResult && (
          <div className="border-t border-slate-200 pt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Extraction Saved · Status:{' '}
                {extractedResult.planStatus === 'conflict_hold'
                  ? 'Held for Conflict Review'
                  : 'Pending Doctor Verification'}
              </h3>
              <span className="text-xs text-slate-600">
                {extractedResult.extracted.medications.length} medication(s) ·{' '}
                {extractedResult.conflictsCount} conflict/review flag(s)
              </span>
            </div>
            <p className="text-xs text-slate-600">{extractedResult.extracted.sourceSummary}</p>
            {extractedResult.extracted.medications.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Medication</th>
                      <th className="py-2 pr-3 font-medium">Dosage</th>
                      <th className="py-2 pr-3 font-medium">Frequency</th>
                      <th className="py-2 font-medium">Review note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {extractedResult.extracted.medications.map((m, idx) => (
                      <tr key={idx} className="border-b border-slate-100">
                        <td className="py-2 pr-3 font-medium text-slate-900">{m.name}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums">{m.dosage}</td>
                        <td className="py-2 pr-3">{m.frequency}</td>
                        <td className="py-2 text-amber-800">
                          {m.unclear ? m.clarificationQuestion || 'Needs doctor verification' : 'Awaiting approval'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
