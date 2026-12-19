import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Clock,
  FileUp,
  Languages,
  Loader2,
  ShieldAlert,
  Upload,
  X,
} from 'lucide-react';
import type {
  DailyTask,
  ExtractedDischargeData,
  PatientFullBundle,
  SupportedLanguage,
} from '../../types/clinical';
import {
  buildDailyScheduleFromExtraction,
  SUPPORTED_LANGUAGES,
} from '../../utils/clinicalRules';
import { apiRequest } from '../../lib/api';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_EXTENSIONS = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.txt'];

interface DraftConflictSummary {
  title?: string;
  category: string;
  description: string;
  severity: string;
}

interface DraftDisplayState {
  planTitle: string;
  planStatus: string;
  extracted: ExtractedDischargeData;
  conflicts: DraftConflictSummary[];
  previewTasks: DailyTask[];
  fileName?: string;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rawText, setRawText] = useState('');
  const [conditionLabel, setConditionLabel] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extractedResult, setExtractedResult] = useState<DraftDisplayState | null>(null);

  const [translating, setTranslating] = useState(false);
  const [translatedInstructions, setTranslatedInstructions] = useState<{
    woundCare: string[];
    activity: string[];
    diet: string[];
  } | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);

  const activePlan = bundle.activePlan;

  // Fallback to the latest persisted unverified draft plan + extracted document if user revisits page
  const latestPersistedDraft = useMemo<DraftDisplayState | null>(() => {
    const newestPending = bundle.pendingPlans[0];
    if (!newestPending) return null;
    const matchedDoc = bundle.documents.find((d) =>
      newestPending.sourceDocumentIds.includes(d.id) && Boolean(d.extractedData)
    );
    if (!matchedDoc?.extractedData) return null;
    const extracted = matchedDoc.extractedData;
    const conflicts: DraftConflictSummary[] = [
      ...extracted.potentialConflicts.map((c) => ({
        category: c.category,
        description: c.description,
        severity: c.severity,
      })),
    ];
    return {
      planTitle: newestPending.title,
      planStatus: newestPending.status,
      extracted,
      conflicts,
      previewTasks: buildDailyScheduleFromExtraction({
        patientId: bundle.patient.id,
        planId: newestPending.id,
        recoveryDay: 1,
        scheduledDate: newestPending.createdAt.slice(0, 10),
        extracted,
      }),
      fileName: matchedDoc.fileName,
    };
  }, [bundle.documents, bundle.patient.id, bundle.pendingPlans]);

  const draftToShow = extractedResult ?? latestPersistedDraft;

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const lowerName = file.name.toLowerCase();
    const hasAllowedExt = ALLOWED_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
    if (!hasAllowedExt) {
      setSelectedFile(null);
      e.target.value = '';
      setError('Unsupported file type. Upload a PDF, PNG, JPEG, WebP, or TXT file.');
      return;
    }
    if (file.size === 0) {
      setSelectedFile(null);
      e.target.value = '';
      setError('The selected file is empty. Please choose a readable document.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setSelectedFile(null);
      e.target.value = '';
      setError('File is too large. Please upload a file smaller than 5 MB.');
      return;
    }
    setSelectedFile(file);
  }

  function clearSelectedFile() {
    setSelectedFile(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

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
        conflictsDetected: DraftConflictSummary[];
        plan: { title: string; status: string };
        previewTasks?: DailyTask[];
      }>(`/api/patients/${bundle.patient.id}/discharge/extract`, {
        method: 'POST',
        body: formData,
        timeoutMs: 90000,
      });

      setExtractedResult({
        planTitle: res.plan.title,
        planStatus: res.plan.status,
        extracted: res.extracted,
        conflicts: Array.isArray(res.conflictsDetected) ? res.conflictsDetected : [],
        previewTasks: Array.isArray(res.previewTasks) ? res.previewTasks : [],
        fileName: selectedFile?.name,
      });
      setRawText('');
      setConditionLabel('');
      clearSelectedFile();
      onPlanExtracted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Extraction failed. Please try again.');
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
                disabled={extracting}
                placeholder="e.g. Diabetes Follow-up Note"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:bg-slate-50"
              />
            </div>
            <div>
              <label htmlFor="discharge-file" className="block text-xs font-medium text-slate-700 mb-1">
                Upload PDF, PNG, JPEG, WebP, or TXT (max 5 MB)
              </label>
              <input
                ref={fileInputRef}
                id="discharge-file"
                type="file"
                disabled={extracting}
                accept=".pdf,.png,.jpg,.jpeg,.webp,.txt"
                onChange={handleFileChange}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-sky-50 file:text-sky-800 hover:file:bg-sky-100 disabled:opacity-60"
              />
              {selectedFile && (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700">
                  <span className="truncate">
                    {selectedFile.name} ({formatFileSize(selectedFile.size)})
                  </span>
                  <button
                    type="button"
                    onClick={clearSelectedFile}
                    disabled={extracting}
                    aria-label="Remove selected file"
                    className="text-slate-500 hover:text-slate-800 shrink-0"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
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
              disabled={extracting}
              placeholder="Example: Take Paracetamol 500 mg twice daily after meals for 5 days at 8:00 AM and 8:00 PM. Keep surgical dressing dry..."
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:bg-slate-50"
            />
          </div>

          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-start justify-between gap-3">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
                className="text-red-700 hover:text-red-900 shrink-0 mt-0.5"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={extracting}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors disabled:opacity-60"
            >
              {extracting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              {extracting ? 'Extracting with Gemini AI...' : 'Convert to Draft Recovery Plan'}
            </button>
            {extracting && (
              <span className="text-xs text-slate-500">
                Uploading document and organizing draft instructions... This may take a few seconds.
              </span>
            )}
          </div>
        </form>

        {draftToShow && (
          <div className="border-t border-slate-200 pt-5 space-y-5">
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-amber-950 text-sm font-semibold">
                  <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {draftToShow.planTitle} ·{' '}
                    {draftToShow.planStatus === 'conflict_hold'
                      ? 'Held for Conflict Review (Not Active)'
                      : 'Draft Pending Doctor Verification (Not Active)'}
                  </span>
                </div>
                <p className="text-xs text-amber-900 leading-relaxed">
                  Your active verified recovery plan has not been changed. A doctor must verify
                  these extracted instructions before medications or schedule tasks become active.
                </p>
              </div>
              <span className="text-xs font-medium text-amber-900 whitespace-nowrap">
                {draftToShow.extracted.medications.length} medication(s) ·{' '}
                {draftToShow.conflicts.length + draftToShow.extracted.unclearItems.length} review
                item(s)
              </span>
            </div>

            {draftToShow.extracted.sourceSummary && (
              <p className="text-xs text-slate-600 leading-relaxed">
                <strong className="text-slate-800">Summary:</strong>{' '}
                {draftToShow.extracted.sourceSummary}
                {draftToShow.fileName ? ` (Source: ${draftToShow.fileName})` : ''}
              </p>
            )}

            {/* Extracted Medicines */}
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Extracted Medicines (Unverified Draft)
              </h3>
              {draftToShow.extracted.medications.length > 0 ? (
                <div className="overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="py-2.5 px-3 font-medium">Medication</th>
                        <th className="py-2.5 px-3 font-medium">Dosage</th>
                        <th className="py-2.5 px-3 font-medium">Frequency</th>
                        <th className="py-2.5 px-3 font-medium">Timing</th>
                        <th className="py-2.5 px-3 font-medium">Duration</th>
                        <th className="py-2.5 px-3 font-medium">Instructions / Review</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draftToShow.extracted.medications.map((m, idx) => (
                        <tr key={idx} className="border-b border-slate-100 last:border-0 align-top">
                          <td className="py-2.5 px-3 font-medium text-slate-900">{m.name}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-800">
                            {m.dosage || 'Unclear'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700">{m.frequency || 'Unclear'}</td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                            {m.timing.length > 0 ? m.timing.join(', ') : 'Needs review'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {m.durationDays ? `${m.durationDays} days` : 'Unclear'}
                          </td>
                          <td className="py-2.5 px-3 space-y-1">
                            {m.instructions && <p className="text-slate-700">{m.instructions}</p>}
                            <p className="text-amber-800 font-medium">
                              {m.unclear
                                ? m.clarificationQuestion || 'Needs doctor clarification'
                                : 'Awaiting doctor verification'}
                            </p>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  No specific medications were listed in this document.
                </p>
              )}
            </div>

            {/* Wound care, Activity, Diet */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-lg border border-slate-200 p-4 space-y-2">
                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  Wound Care
                </h4>
                {draftToShow.extracted.woundCareInstructions.length > 0 ? (
                  <ul className="list-disc list-inside text-xs text-slate-700 space-y-1 leading-relaxed">
                    {draftToShow.extracted.woundCareInstructions.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">None specified in document.</p>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 p-4 space-y-2">
                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  Diet Recommendations
                </h4>
                {draftToShow.extracted.dietRecommendations.length > 0 ? (
                  <ul className="list-disc list-inside text-xs text-slate-700 space-y-1 leading-relaxed">
                    {draftToShow.extracted.dietRecommendations.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">None specified in document.</p>
                )}
              </div>

              <div className="rounded-lg border border-slate-200 p-4 space-y-2">
                <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  Activity Restrictions
                </h4>
                {draftToShow.extracted.activityRestrictions.length > 0 ? (
                  <ul className="list-disc list-inside text-xs text-slate-700 space-y-1 leading-relaxed">
                    {draftToShow.extracted.activityRestrictions.map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">None specified in document.</p>
                )}
              </div>
            </div>

            {/* Follow-up dates & Emergency signs */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-lg border border-slate-200 p-4 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 uppercase tracking-wide">
                  <CalendarDays className="h-3.5 w-3.5 text-sky-700" aria-hidden="true" />
                  Follow-up Appointments
                </div>
                {draftToShow.extracted.followUpDates.length > 0 ? (
                  <ul className="space-y-1.5 text-xs text-slate-700">
                    {draftToShow.extracted.followUpDates.map((f, i) => (
                      <li key={i} className="border-b border-slate-100 pb-1.5 last:border-0">
                        <span className="font-mono font-medium text-slate-900">{f.date}</span> —{' '}
                        {f.purpose}
                        {f.location ? ` (${f.location})` : ''}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No follow-up dates extracted.</p>
                )}
              </div>

              <div className="rounded-lg border border-red-200 bg-red-50/70 p-4 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-red-900 uppercase tracking-wide">
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Emergency Warning Signs
                </div>
                {draftToShow.extracted.emergencyWarningSigns.length > 0 ? (
                  <ul className="list-disc list-inside text-xs text-red-800 space-y-1">
                    {draftToShow.extracted.emergencyWarningSigns.map((sign, i) => (
                      <li key={i}>{sign}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-red-800">
                    Seek immediate care for chest pain, breathing trouble, high fever, or heavy
                    bleeding.
                  </p>
                )}
              </div>
            </div>

            {/* Unclear items & Flagged conflicts */}
            {(draftToShow.extracted.unclearItems.length > 0 || draftToShow.conflicts.length > 0) && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 space-y-2">
                <h4 className="text-xs font-semibold text-amber-950 uppercase tracking-wide">
                  Conflicts &amp; Items Flagged for Doctor Review
                </h4>
                <ul className="space-y-1.5 text-xs text-amber-900">
                  {draftToShow.conflicts.map((c, i) => (
                    <li key={`c-${i}`}>
                      <strong className="capitalize">{c.category.replace('_', ' ')}:</strong>{' '}
                      {c.title ? `${c.title} — ` : ''}
                      {c.description}
                    </li>
                  ))}
                  {draftToShow.extracted.unclearItems.map((u, i) => (
                    <li key={`u-${i}`}>
                      <strong>Needs clarification:</strong> {u}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Draft Daily Schedule Preview */}
            {draftToShow.previewTasks.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                    Draft Daily Schedule Preview (Not Active Yet)
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Activates only after doctor verification
                  </span>
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                  {draftToShow.previewTasks.map((task) => (
                    <div
                      key={task.id}
                      className="px-3.5 py-2.5 flex items-start gap-3 text-xs"
                    >
                      <span className="font-mono tabular-nums font-semibold text-sky-900 w-12 shrink-0">
                        {task.scheduledTime}
                      </span>
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900">{task.title}</p>
                        <p className="text-slate-600 mt-0.5">{task.description}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
