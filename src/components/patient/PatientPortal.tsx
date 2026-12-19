import { useCallback, useEffect, useState } from 'react';
import {
  CalendarDays,
  CheckCircle2,
  Clock,
  FileText,
  Home,
  LogOut,
  MessageCircleHeart,
  PhoneCall,
  Pill,
  SkipForward,
  Stethoscope,
  UserRound,
} from 'lucide-react';
import type {
  DailyTask,
  PatientFullBundle,
  SupportedLanguage,
  TaskStatus,
  User,
} from '../../types/clinical';
import { SUPPORTED_LANGUAGES } from '../../utils/clinicalRules';
import { apiRequest } from '../../lib/api';
import { AvatarImage, formatShortTime, RiskIndicator } from '../ui/SharedUI';
import { DailyCheckInView } from './DailyCheckInView';
import { DischargeConverterView } from './DischargeConverterView';
import { RecoveryAssistantView } from './RecoveryAssistantView';

type PatientTab =
  | 'home'
  | 'plan'
  | 'medicines'
  | 'checkin'
  | 'assistant'
  | 'appointments'
  | 'profile';

const NAV_ITEMS: Array<{ id: PatientTab; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'plan', label: 'My Recovery Plan', icon: FileText },
  { id: 'medicines', label: 'Medicines', icon: Pill },
  { id: 'checkin', label: 'Daily Check-in', icon: Stethoscope },
  { id: 'assistant', label: 'AI Assistant', icon: MessageCircleHeart },
  { id: 'appointments', label: 'Appointments', icon: CalendarDays },
  { id: 'profile', label: 'Profile', icon: UserRound },
];

export function PatientPortal({
  user,
  patientId,
  onSignOut,
}: {
  user: User;
  patientId: string;
  onSignOut: () => void;
}) {
  const [tab, setTab] = useState<PatientTab>('home');
  const [bundle, setBundle] = useState<PatientFullBundle | null>(null);
  const [language, setLanguage] = useState<SupportedLanguage>(user.preferredLanguage);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingTaskId, setSavingTaskId] = useState<string | null>(null);

  // Appointment request form
  const [apptTitle, setApptTitle] = useState('');
  const [apptDate, setApptDate] = useState(new Date().toISOString().slice(0, 10));
  const [apptTime, setApptTime] = useState('10:30');
  const [apptMsg, setApptMsg] = useState<string | null>(null);

  // Profile preferences
  const [prefSaved, setPrefSaved] = useState<string | null>(null);
  const [reminderTime, setReminderTime] = useState('21:00');
  const [emergencyName, setEmergencyName] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');
  const [inAppPref, setInAppPref] = useState(true);
  const [emailPref, setEmailPref] = useState(true);
  const [smsPref, setSmsPref] = useState(false);

  const loadBundle = useCallback(async () => {
    try {
      const data = await apiRequest<PatientFullBundle>(`/api/patients/${patientId}/bundle`);
      setBundle(data);
      setLanguage(data.patient.preferredLanguage);
      setReminderTime(data.patient.checkInReminderTime);
      setEmergencyName(data.patient.emergencyContactName);
      setEmergencyPhone(data.patient.emergencyContactPhone);
      setInAppPref(data.patient.notificationPrefs.inApp);
      setEmailPref(data.patient.notificationPrefs.email);
      setSmsPref(data.patient.notificationPrefs.sms);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your recovery details.');
    } finally {
      setLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  async function updateTaskStatus(task: DailyTask, status: TaskStatus) {
    setSavingTaskId(task.id);
    try {
      await apiRequest(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, snoozedMinutes: status === 'snoozed' ? 30 : undefined }),
      });
      await loadBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update task.');
    } finally {
      setSavingTaskId(null);
    }
  }

  async function saveLanguage(lang: SupportedLanguage) {
    setLanguage(lang);
    try {
      await apiRequest(`/api/patients/${patientId}/preferences`, {
        method: 'PATCH',
        body: JSON.stringify({ preferredLanguage: lang }),
      });
    } catch {
      // keep local selection smoothly
    }
  }

  async function handleSavePreferences(e: React.FormEvent) {
    e.preventDefault();
    setPrefSaved(null);
    try {
      await apiRequest(`/api/patients/${patientId}/preferences`, {
        method: 'PATCH',
        body: JSON.stringify({
          preferredLanguage: language,
          checkInReminderTime: reminderTime,
          emergencyContactName: emergencyName,
          emergencyContactPhone: emergencyPhone,
          notificationPrefs: { inApp: inAppPref, email: emailPref, sms: smsPref },
        }),
      });
      setPrefSaved('Preferences saved.');
      await loadBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save preferences.');
    }
  }

  async function handleRequestAppointment(e: React.FormEvent) {
    e.preventDefault();
    setApptMsg(null);
    try {
      await apiRequest('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          patientId,
          title: apptTitle,
          date: apptDate,
          time: apptTime,
          location: 'City Care Outpatient Clinic (Demo)',
          type: 'follow_up',
        }),
      });
      setApptTitle('');
      setApptMsg('Follow-up appointment added to your calendar.');
      await loadBundle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add appointment.');
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8 text-sm text-slate-600">
        Loading your recovery dashboard...
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
        <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-md text-center space-y-3">
          <p className="text-sm text-red-700">{error || 'Patient profile unavailable.'}</p>
          <button
            type="button"
            onClick={onSignOut}
            className="px-4 py-2 text-sm font-semibold text-white bg-sky-700 rounded-lg"
          >
            Back to Sign In
          </button>
        </div>
      </div>
    );
  }

  const todayTasks = bundle.tasks;
  const latestCheckIn = bundle.checkIns[0];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200 no-print">
        <div className="p-5 border-b border-slate-100">
          <span className="text-base font-bold text-sky-900 block">Home Alone After Surgery</span>
          <p className="text-xs text-slate-500 mt-0.5">
            Patient Portal {bundle.patient.isDemo ? '· Demo Mode' : ''}
          </p>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Patient navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-sky-50 text-sky-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-3">
          <div className="flex items-center gap-2.5">
            <AvatarImage src={bundle.patient.avatarUrl} alt={bundle.patient.name} size="sm" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{bundle.patient.name}</p>
              <p className="text-[11px] text-slate-500 truncate">
                {bundle.patient.patientCode} · Day {bundle.metrics.recoveryDay}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Switch Account / Sign Out
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 pb-20 lg:pb-0">
        {/* Mobile Header (compact for <= 15% sticky budget) */}
        <header className="lg:hidden sticky top-0 z-20 bg-white border-b border-slate-200 px-4 py-2.5 flex items-center justify-between gap-3 no-print">
          <span className="text-sm font-bold text-sky-900 truncate">Home Alone After Surgery</span>
          <button
            type="button"
            onClick={onSignOut}
            className="text-xs font-medium text-slate-700 border border-slate-200 rounded-lg px-2.5 py-1.5 whitespace-nowrap shrink-0"
          >
            Sign Out
          </button>
        </header>

        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
          {error && (
            <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          {tab === 'home' && (
            <div className="space-y-6">
              {/* Patient Header */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <AvatarImage src={bundle.patient.avatarUrl} alt={bundle.patient.name} size="xl" />
                  <div className="min-w-0">
                    <h1 className="text-2xl font-bold text-slate-900 truncate">
                      Hello, {bundle.patient.name}
                    </h1>
                    <p className="text-sm text-slate-600 mt-0.5">
                      {bundle.surgery?.surgeryType ?? 'Post-surgery recovery'} · Surgery date{' '}
                      <span className="font-mono tabular-nums">
                        {bundle.surgery?.surgeryDate ?? 'N/A'}
                      </span>
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Care team: {bundle.doctor?.name ?? 'Assigned physician'} ·{' '}
                      {bundle.patient.isDemo ? 'Simulated demo record' : 'Active monitoring'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-start sm:items-end gap-2 shrink-0">
                  <RiskIndicator level={bundle.patient.currentRiskLevel} />
                  <button
                    type="button"
                    onClick={() => setTab('checkin')}
                    className="w-full sm:w-auto px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Start Daily Check-in
                  </button>
                </div>
              </div>

              {/* Emergency / Conflict notices */}
              {bundle.activePlan?.status === 'conflict_hold' && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
                  <strong>Some instructions are paused for your safety:</strong>{' '}
                  {bundle.doctor?.name ?? 'Your doctor'} is reviewing{' '}
                  {bundle.conflicts.filter((c) => c.status !== 'resolved').length} conflicting
                  instruction(s) across your medical conditions before activating updates.
                </div>
              )}

              {/* Recovery Progress Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Recovery Day</p>
                  <p className="text-2xl font-bold text-sky-900 mt-1 tabular-nums">
                    Day {bundle.metrics.recoveryDay}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    of {bundle.surgery?.recoveryDurationDays ?? 14} expected days
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Overall Progress</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-teal-800 mt-1">
                    {bundle.metrics.progressPct}%
                  </p>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full mt-2 overflow-hidden">
                    <div
                      className="h-full bg-teal-600"
                      style={{ width: `${bundle.metrics.progressPct}%` }}
                    />
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Medication Adherence</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {bundle.metrics.medicationAdherencePct}%
                  </p>
                  <p className="text-xs text-slate-500 mt-1">Do not double missed doses</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Today&apos;s Tasks</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {bundle.metrics.completedTasksCount}/{todayTasks.length}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    {bundle.metrics.pendingTasksCount} pending
                  </p>
                </div>
              </div>

              {/* Today's Interactive Timeline */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3 mb-4">
                    <h2 className="text-base font-semibold text-slate-900">
                      Today&apos;s Recovery Schedule
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab('plan')}
                      className="text-xs font-medium text-sky-700 hover:underline whitespace-nowrap"
                    >
                      View full plan
                    </button>
                  </div>

                  {todayTasks.length === 0 ? (
                    <p className="text-sm text-slate-500 py-6 text-center">
                      No scheduled tasks yet. Upload your discharge instructions to build a draft
                      schedule.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {todayTasks.map((task) => (
                        <div
                          key={task.id}
                          className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <span className="font-mono tabular-nums text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-100 rounded px-2 py-1 shrink-0">
                              {task.scheduledTime}
                            </span>
                            <div className="min-w-0">
                              <p
                                className={`text-sm font-medium ${
                                  task.status === 'completed'
                                    ? 'text-slate-500 line-through'
                                    : 'text-slate-900'
                                }`}
                              >
                                {task.title}
                              </p>
                              <p className="text-xs text-slate-500 mt-0.5">{task.description}</p>
                              <p className="text-[11px] text-slate-400 mt-1 capitalize">
                                {task.category.replace('_', ' ')} · Status: {task.status}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center justify-end sm:justify-start gap-1.5 shrink-0">
                            {task.status !== 'completed' && (
                              <button
                                type="button"
                                disabled={savingTaskId === task.id}
                                onClick={() => updateTaskStatus(task, 'completed')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg disabled:opacity-50"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                Done
                              </button>
                            )}
                            {task.status === 'pending' && (
                              <>
                                <button
                                  type="button"
                                  disabled={savingTaskId === task.id}
                                  onClick={() => updateTaskStatus(task, 'snoozed')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
                                >
                                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                  Snooze
                                </button>
                                <button
                                  type="button"
                                  disabled={savingTaskId === task.id}
                                  onClick={() => updateTaskStatus(task, 'skipped')}
                                  className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-slate-600 border border-slate-200 rounded-lg hover:bg-slate-50"
                                >
                                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                                  Skip
                                </button>
                              </>
                            )}
                            {task.status === 'completed' && (
                              <button
                                type="button"
                                disabled={savingTaskId === task.id}
                                onClick={() => updateTaskStatus(task, 'pending')}
                                className="text-xs text-slate-500 hover:text-slate-800 px-2 py-1"
                              >
                                Undo
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>

                {/* Right Column: Check-in & Upcoming Appointments */}
                <div className="space-y-4">
                  <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <h2 className="text-sm font-semibold text-slate-900">Daily Check-in Status</h2>
                    {latestCheckIn ? (
                      <div className="space-y-2">
                        <RiskIndicator level={latestCheckIn.riskClassification} compact />
                        <p className="text-xs text-slate-600">
                          Last submitted: {formatShortTime(latestCheckIn.timestamp)}
                        </p>
                        <p className="text-xs text-slate-500">
                          Pain: <span className="font-mono tabular-nums">{latestCheckIn.answers.painLevel}/10</span> · Temp:{' '}
                          <span className="font-mono tabular-nums">
                            {latestCheckIn.answers.temperatureC ? `${latestCheckIn.answers.temperatureC}°C` : 'Not entered'}
                          </span>
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">No check-in recorded yet today.</p>
                    )}
                    <button
                      type="button"
                      onClick={() => setTab('checkin')}
                      className="w-full py-2 px-3 text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100"
                    >
                      Complete Check-in Now
                    </button>
                  </section>

                  <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <h2 className="text-sm font-semibold text-slate-900">Upcoming Appointments</h2>
                    {bundle.appointments.length === 0 ? (
                      <p className="text-xs text-slate-500">No upcoming appointments scheduled.</p>
                    ) : (
                      bundle.appointments.slice(0, 2).map((appt) => (
                        <div key={appt.id} className="text-xs border-b border-slate-100 pb-2.5 last:border-0 last:pb-0">
                          <p className="font-semibold text-slate-900">{appt.title}</p>
                          <p className="text-slate-600 mt-0.5 font-mono tabular-nums">
                            {appt.date} · {appt.time}
                          </p>
                          <p className="text-slate-500">{appt.location}</p>
                        </div>
                      ))
                    )}
                  </section>

                  <section className="bg-red-50/70 border border-red-200 rounded-xl p-4 space-y-1.5">
                    <div className="flex items-center gap-2 text-red-900 text-xs font-semibold">
                      <PhoneCall className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Emergency Help
                    </div>
                    <p className="text-xs text-red-800 leading-relaxed">
                      For chest pain, severe breathing difficulty, uncontrolled bleeding, or fainting,
                      call <strong>108 / 112</strong> or visit the nearest emergency department immediately.
                    </p>
                  </section>
                </div>
              </div>
            </div>
          )}

          {tab === 'plan' && (
            <DischargeConverterView
              bundle={bundle}
              language={language}
              onLanguageChange={saveLanguage}
              onPlanExtracted={loadBundle}
            />
          )}

          {tab === 'medicines' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Medicines &amp; Reminders</h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  Never double a missed medication dose without asking your doctor or pharmacist first.
                </p>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {bundle.medications.map((med) => (
                  <div key={med.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-base font-semibold text-slate-900">{med.name}</h2>
                      <span
                        className={`text-xs font-medium px-2 py-0.5 rounded border whitespace-nowrap ${
                          med.verifiedByDoctor
                            ? 'text-teal-800 bg-teal-50 border-teal-200'
                            : 'text-amber-900 bg-amber-50 border-amber-200'
                        }`}
                      >
                        {med.verifiedByDoctor ? 'Doctor verified' : 'Held for review'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 font-mono tabular-nums">
                      {med.dosage} · {med.frequency}
                    </p>
                    <p className="text-xs text-slate-600">
                      Timing: <span className="font-mono">{med.timing.join(', ')}</span> · Duration:{' '}
                      <span className="font-mono tabular-nums">{med.durationDays} days</span>
                    </p>
                    <p className="text-xs text-slate-500 pt-1">{med.instructions}</p>
                    {med.clarificationNote && (
                      <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 mt-2">
                        {med.clarificationNote}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'checkin' && (
            <DailyCheckInView
              patientId={patientId}
              language={language}
              onLanguageChange={saveLanguage}
              onSubmitted={loadBundle}
            />
          )}

          {tab === 'assistant' && (
            <RecoveryAssistantView
              bundle={bundle}
              language={language}
              onLanguageChange={saveLanguage}
            />
          )}

          {tab === 'appointments' && (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Appointments &amp; Care Team</h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  Assigned physician: {bundle.doctor?.name ?? 'Care team'} · {bundle.doctor?.phone}
                </p>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-3">
                  {bundle.appointments.map((appt) => (
                    <div key={appt.id} className="bg-white border border-slate-200 rounded-xl p-5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-base font-semibold text-slate-900">{appt.title}</h2>
                        <span className="text-xs font-mono tabular-nums text-sky-800 font-medium">
                          {appt.date} · {appt.time}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-1">
                        {appt.doctorName} · {appt.location} · {appt.type.replace('_', ' ')}
                      </p>
                      {appt.notes && <p className="text-xs text-slate-500 mt-2">{appt.notes}</p>}
                    </div>
                  ))}
                </div>

                <form
                  onSubmit={handleRequestAppointment}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit"
                >
                  <h2 className="text-sm font-semibold text-slate-900">Add Follow-up Visit</h2>
                  <div>
                    <label htmlFor="appt-title" className="block text-xs font-medium text-slate-700 mb-1">
                      Reason / Title
                    </label>
                    <input
                      id="appt-title"
                      required
                      value={apptTitle}
                      onChange={(e) => setApptTitle(e.target.value)}
                      placeholder="e.g. Dressing check"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="appt-date" className="block text-xs font-medium text-slate-700 mb-1">
                        Date
                      </label>
                      <input
                        id="appt-date"
                        type="date"
                        required
                        value={apptDate}
                        onChange={(e) => setApptDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="appt-time" className="block text-xs font-medium text-slate-700 mb-1">
                        Time
                      </label>
                      <input
                        id="appt-time"
                        type="time"
                        required
                        value={apptTime}
                        onChange={(e) => setApptTime(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                      />
                    </div>
                  </div>
                  {apptMsg && <p className="text-xs text-teal-800">{apptMsg}</p>}
                  <button
                    type="submit"
                    className="w-full py-2 px-3 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
                  >
                    Schedule Visit
                  </button>
                </form>
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <form
              onSubmit={handleSavePreferences}
              className="max-w-xl bg-white border border-slate-200 rounded-xl p-6 space-y-5"
            >
              <div>
                <h1 className="text-xl font-bold text-slate-900">Profile &amp; Preferences</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Patient ID: {bundle.patient.patientCode} · Consent recorded:{' '}
                  {formatShortTime(bundle.patient.consentAcceptedAt)}
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pref-lang" className="block text-xs font-medium text-slate-700 mb-1">
                    Preferred Language
                  </label>
                  <select
                    id="pref-lang"
                    value={language}
                    onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label} ({l.nativeLabel})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pref-time" className="block text-xs font-medium text-slate-700 mb-1">
                    Daily Check-in Reminder Time
                  </label>
                  <input
                    id="pref-time"
                    type="time"
                    value={reminderTime}
                    onChange={(e) => setReminderTime(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="pref-em-name" className="block text-xs font-medium text-slate-700 mb-1">
                    Emergency Contact Name
                  </label>
                  <input
                    id="pref-em-name"
                    value={emergencyName}
                    onChange={(e) => setEmergencyName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="pref-em-phone" className="block text-xs font-medium text-slate-700 mb-1">
                    Emergency Contact Phone
                  </label>
                  <input
                    id="pref-em-phone"
                    value={emergencyPhone}
                    onChange={(e) => setEmergencyPhone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <fieldset className="space-y-2 border-t border-slate-100 pt-4">
                <legend className="text-xs font-semibold text-slate-800 mb-1">
                  Reminder Channels
                </legend>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={inAppPref} onChange={(e) => setInAppPref(e.target.checked)} />
                  In-app notifications (active)
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={emailPref} onChange={(e) => setEmailPref(e.target.checked)} />
                  Email reminders (requires email webhook configuration)
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" checked={smsPref} onChange={(e) => setSmsPref(e.target.checked)} />
                  SMS reminders (requires SMS provider configuration)
                </label>
              </fieldset>

              {prefSaved && <p className="text-xs font-medium text-teal-800">{prefSaved}</p>}
              <button
                type="submit"
                className="px-5 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
              >
                Save Preferences
              </button>
            </form>
          )}
        </main>

        {/* Mobile Bottom Navigation (compact single row) */}
        <nav
          aria-label="Mobile patient navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-20 bg-white border-t border-slate-200 grid grid-cols-5 py-1.5 px-1 no-print"
        >
          {[
            { id: 'home' as PatientTab, label: 'Home', icon: Home },
            { id: 'plan' as PatientTab, label: 'Plan', icon: FileText },
            { id: 'checkin' as PatientTab, label: 'Check-in', icon: Stethoscope },
            { id: 'assistant' as PatientTab, label: 'Assistant', icon: MessageCircleHeart },
            { id: 'medicines' as PatientTab, label: 'Meds', icon: Pill },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-lg text-[11px] font-medium ${
                  tab === item.id ? 'text-sky-800 bg-sky-50' : 'text-slate-600'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
