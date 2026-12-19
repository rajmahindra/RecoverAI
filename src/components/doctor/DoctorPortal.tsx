import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  CheckCircle2,
  FileText,
  GitCompareArrows,
  LayoutDashboard,
  LogOut,
  PhoneCall,
  Printer,
  Search,
  Settings,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AlertItem,
  AlertStatus,
  ClinicalConflict,
  DoctorProfile,
  NotificationItem,
  PatientFullBundle,
  RiskLevel,
  User,
} from '../../types/clinical';
import { apiRequest } from '../../lib/api';
import {
  AvatarImage,
  formatAlertStatus,
  formatShortTime,
  RiskIndicator,
} from '../ui/SharedUI';

type DoctorTab =
  | 'dashboard'
  | 'patients'
  | 'alerts'
  | 'analytics'
  | 'conflicts'
  | 'reports'
  | 'settings';

interface DoctorOverviewResponse {
  doctor: DoctorProfile | null;
  stats: {
    totalAssigned: number;
    recoveringNormally: number;
    needsAttention: number;
    urgentAlerts: number;
    missedCheckIns: number;
    pendingReviews: number;
  };
  patients: PatientFullBundle[];
  alerts: AlertItem[];
  conflicts: ClinicalConflict[];
  notifications: NotificationItem[];
}

const NAV_ITEMS: Array<{ id: DoctorTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'patients', label: 'Patients', icon: Users },
  { id: 'alerts', label: 'Alerts', icon: Bell },
  { id: 'analytics', label: 'Recovery Analytics', icon: BarChart3 },
  { id: 'conflicts', label: 'Clinical Conflicts', icon: GitCompareArrows },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function DoctorPortal({
  user,
  onSignOut,
}: {
  user: User;
  onSignOut: () => void;
}) {
  const [tab, setTab] = useState<DoctorTab>('dashboard');
  const [data, setData] = useState<DoctorOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [filterRisk, setFilterRisk] = useState<'ALL' | RiskLevel | 'MISSED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);

  // Detail action states
  const [noteText, setNoteText] = useState('');
  const [noteType, setNoteType] = useState<'clinician_confirmed' | 'care_instruction' | 'follow_up_call'>(
    'clinician_confirmed'
  );
  const [overrideLevel, setOverrideLevel] = useState<RiskLevel>('YELLOW');
  const [overrideReason, setOverrideReason] = useState('');
  const [reminderText, setReminderText] = useState('');
  const [reminderChannel, setReminderChannel] = useState<'in_app' | 'email' | 'sms'>('in_app');

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<DoctorOverviewResponse>('/api/doctor/overview');
      setData(res);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load doctor dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filteredPatients = useMemo(() => {
    if (!data) return [];
    return data.patients.filter((b) => {
      if (filterRisk === 'MISSED' && b.nonResponse.stage === 'ok') return false;
      if (filterRisk !== 'ALL' && filterRisk !== 'MISSED' && b.patient.currentRiskLevel !== filterRisk) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match =
          b.patient.name.toLowerCase().includes(q) ||
          b.patient.patientCode.toLowerCase().includes(q) ||
          (b.surgery?.surgeryType.toLowerCase().includes(q) ?? false);
        if (!match) return false;
      }
      return true;
    });
  }, [data, filterRisk, searchQuery]);

  const selectedBundle = useMemo(() => {
    if (!data) return null;
    if (selectedPatientId) {
      return data.patients.find((p) => p.patient.id === selectedPatientId) ?? null;
    }
    return data.patients[0] ?? null;
  }, [data, selectedPatientId]);

  const analyticsComparison = useMemo(() => {
    if (!data) return [];
    return data.patients.map((b) => ({
      name: b.patient.name.split(' ')[0],
      adherence: b.metrics.medicationAdherencePct,
      checkInRate: b.metrics.checkInCompletionPct,
      latestPain: b.checkIns[0]?.answers.painLevel ?? 0,
    }));
  }, [data]);

  async function updateAlertStatus(alert: AlertItem, status: AlertStatus) {
    setError(null);
    setActionMsg(null);
    try {
      await apiRequest(`/api/alerts/${alert.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          resolutionNote: status === 'resolved' ? 'Reviewed and addressed by physician.' : undefined,
        }),
      });
      setActionMsg(`Alert for ${alert.patientName} updated to ${formatAlertStatus(status)}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update alert.');
    }
  }

  async function updateConflict(conflict: ClinicalConflict, status: ClinicalConflict['status'], note?: string) {
    setError(null);
    setActionMsg(null);
    try {
      await apiRequest(`/api/conflicts/${conflict.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status, resolutionNote: note }),
      });
      setActionMsg(
        status === 'resolved'
          ? `Resolved conflict "${conflict.title}".`
          : `Updated conflict status to ${status.replace('_', ' ')}.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update conflict.');
    }
  }

  async function approvePlan(planId: string) {
    setError(null);
    setActionMsg(null);
    try {
      const res = await apiRequest<{ generatedTasksCount: number }>(`/api/plans/${planId}/approve`, {
        method: 'POST',
      });
      setActionMsg(
        `Recovery plan verified and activated (${res.generatedTasksCount} daily schedule tasks created).`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve plan.');
    }
  }

  async function handleAddNote(e: React.FormEvent, patientId: string) {
    e.preventDefault();
    if (!noteText.trim()) return;
    setError(null);
    try {
      await apiRequest(`/api/patients/${patientId}/notes`, {
        method: 'POST',
        body: JSON.stringify({ content: noteText.trim(), observationType: noteType }),
      });
      setNoteText('');
      setActionMsg('Clinical note saved.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save note.');
    }
  }

  async function handleOverrideRisk(e: React.FormEvent, patientId: string) {
    e.preventDefault();
    if (!overrideReason.trim()) return;
    setError(null);
    try {
      await apiRequest(`/api/patients/${patientId}/risk-override`, {
        method: 'POST',
        body: JSON.stringify({ level: overrideLevel, reason: overrideReason.trim() }),
      });
      setOverrideReason('');
      setActionMsg(`Risk classification updated to ${overrideLevel}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not override risk level.');
    }
  }

  async function handleSendReminder(patientId: string, customText?: string) {
    const msg = (customText ?? reminderText).trim();
    if (!msg) return;
    setError(null);
    try {
      const res = await apiRequest<{ notification: NotificationItem }>(
        `/api/patients/${patientId}/send-reminder`,
        {
          method: 'POST',
          body: JSON.stringify({ channel: reminderChannel, message: msg }),
        }
      );
      setReminderText('');
      setActionMsg(
        res.notification.deliveryStatus === 'delivered'
          ? `Reminder delivered via ${reminderChannel.replace('_', ' ')}.`
          : `Saved in-app; external ${reminderChannel} provider webhook is not configured.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send reminder.');
    }
  }

  function openPatientDetail(patientId: string) {
    setSelectedPatientId(patientId);
    setTab('patients');
  }

  if (loading || !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8 text-sm text-slate-600">
        {error ? error : 'Loading clinician monitoring dashboard...'}
      </div>
    );
  }

  const openAlerts = data.alerts.filter((a) => a.status !== 'resolved');
  const openConflicts = data.conflicts.filter((c) => c.status !== 'resolved');
  const nonRespondingPatients = data.patients.filter((p) => p.nonResponse.stage !== 'ok');

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 bg-white border-r border-slate-200 no-print">
        <div className="p-5 border-b border-slate-100">
          <span className="text-base font-bold text-sky-900 block">Home Alone After Surgery</span>
          <p className="text-xs text-slate-500 mt-0.5">Clinician Workspace · Demo Mode</p>
        </div>

        <nav className="flex-1 p-3 space-y-1" aria-label="Doctor navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            const count =
              item.id === 'alerts'
                ? openAlerts.length
                : item.id === 'conflicts'
                  ? openConflicts.length
                  : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-sky-50 text-sky-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {count > 0 && (
                  <span className="font-mono tabular-nums text-xs text-slate-500">{count}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-100 space-y-3">
          <div className="flex items-center gap-2.5">
            <AvatarImage src={user.avatarUrl} alt={user.name} size="sm" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{user.name}</p>
              <p className="text-[11px] text-slate-500 truncate">
                {data.doctor?.specialty ?? 'Post-Operative Care'}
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
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 py-3.5 flex items-center justify-between gap-4 no-print">
          <div className="min-w-0">
            <p className="text-xs text-slate-500">
              Care Management / {NAV_ITEMS.find((n) => n.id === tab)?.label}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              Export PDF
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="lg:hidden px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg whitespace-nowrap"
            >
              Sign Out
            </button>
          </div>
        </header>

        {/* Mobile Tab Bar */}
        <nav
          aria-label="Mobile doctor tabs"
          className="lg:hidden bg-white border-b border-slate-200 px-3 py-2 flex items-center gap-1.5 overflow-x-auto no-print"
        >
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === item.id ? 'bg-sky-100 text-sky-900' : 'text-slate-600'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6">
          {error && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 no-print">
              {error}
            </div>
          )}
          {actionMsg && (
            <div className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900 no-print">
              {actionMsg}
            </div>
          )}

          {tab === 'dashboard' && (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Clinical Monitoring Overview</h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  Demo Mode: Displaying fictional patient profiles, simulated alerts, and AI-assisted
                  triage rules.
                </p>
              </div>

              {/* 6-KPI Strip */}
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
                {[
                  { label: 'Total Assigned', value: data.stats.totalAssigned, color: 'text-slate-900' },
                  { label: 'Normal (Green)', value: data.stats.recoveringNormally, color: 'text-teal-800' },
                  { label: 'Needs Attention', value: data.stats.needsAttention, color: 'text-amber-800' },
                  { label: 'Urgent Alerts', value: data.stats.urgentAlerts, color: 'text-red-700' },
                  { label: 'Missed Check-ins', value: data.stats.missedCheckIns, color: 'text-amber-900' },
                  { label: 'Pending Reviews', value: data.stats.pendingReviews, color: 'text-sky-900' },
                ].map((kpi) => (
                  <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-4">
                    <p className="text-xs text-slate-500">{kpi.label}</p>
                    <p className={`text-2xl font-bold font-mono tabular-nums mt-1 ${kpi.color}`}>
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>

              {/* Non-Response Escalation Warning Panel */}
              {nonRespondingPatients.length > 0 && (
                <section className="bg-amber-50/70 border border-amber-200 rounded-xl p-5 space-y-3">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="flex-1 min-w-0">
                      <h2 className="text-sm font-semibold text-amber-950">
                        Patient Non-Response Detection ({nonRespondingPatients.length})
                      </h2>
                      <p className="text-xs text-amber-900 mt-0.5">
                        Silence is treated as an unconfirmed status—not a confirmed emergency. Follow
                        your care team&apos;s outreach protocol.
                      </p>
                    </div>
                  </div>
                  <div className="divide-y divide-amber-200/70">
                    {nonRespondingPatients.map((b) => (
                      <div
                        key={b.patient.id}
                        className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="text-xs text-amber-950">
                          <span className="font-semibold">{b.patient.name}</span> ·{' '}
                          <span>{b.nonResponse.label}</span>
                          <p className="text-amber-900/90 mt-0.5">
                            Last successful check-in:{' '}
                            <span className="font-mono tabular-nums">
                              {formatShortTime(b.patient.lastSuccessfulCheckInAt)}
                            </span>{' '}
                            ({b.nonResponse.hoursSinceLastCheckIn}h ago)
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              handleSendReminder(
                                b.patient.id,
                                'Checking in from your care team. Please complete your daily check-in or reply when comfortable.'
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-300 rounded-lg hover:bg-amber-100"
                          >
                            <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                            Send Follow-up
                          </button>
                          <button
                            type="button"
                            onClick={() => openPatientDetail(b.patient.id)}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
                          >
                            Open Profile
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Patient Monitoring Table */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <h2 className="text-base font-semibold text-slate-900">Patient Monitoring Queue</h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative w-full sm:w-56">
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search patient or surgery"
                        className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-sky-600"
                      />
                    </div>
                    <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                      {(
                        [
                          { id: 'ALL', label: 'All' },
                          { id: 'RED', label: 'Urgent' },
                          { id: 'YELLOW', label: 'Attention' },
                          { id: 'GREEN', label: 'Normal' },
                          { id: 'MISSED', label: 'Missed' },
                        ] as const
                      ).map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setFilterRisk(f.id)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap ${
                            filterRisk === f.id
                              ? 'bg-white text-slate-900 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2.5 pr-3 font-medium">Patient</th>
                        <th className="py-2.5 pr-3 font-medium">Surgery</th>
                        <th className="py-2.5 pr-3 font-medium text-right">Day</th>
                        <th className="py-2.5 pr-3 font-medium text-right">Pain</th>
                        <th className="py-2.5 pr-3 font-medium text-right">Temp</th>
                        <th className="py-2.5 pr-3 font-medium">Risk Classification</th>
                        <th className="py-2.5 pr-3 font-medium">Last Check-in</th>
                        <th className="py-2.5 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredPatients.map((b) => {
                        const latest = b.checkIns[0];
                        return (
                          <tr key={b.patient.id} className="border-b border-slate-100 hover:bg-slate-50/70">
                            <td className="py-3 pr-3">
                              <div className="flex items-center gap-2.5">
                                <AvatarImage src={b.patient.avatarUrl} alt={b.patient.name} size="sm" />
                                <div>
                                  <p className="font-semibold text-slate-900 whitespace-nowrap">
                                    {b.patient.name}
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-500">
                                    {b.patient.patientCode}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 pr-3 text-slate-700">{b.surgery?.surgeryType}</td>
                            <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-800">
                              Day {b.metrics.recoveryDay}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-800">
                              {latest ? `${latest.answers.painLevel}/10` : '—'}
                            </td>
                            <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-800">
                              {latest?.answers.temperatureC
                                ? `${latest.answers.temperatureC.toFixed(1)}°C`
                                : '—'}
                            </td>
                            <td className="py-3 pr-3">
                              <RiskIndicator level={b.patient.currentRiskLevel} compact />
                            </td>
                            <td className="py-3 pr-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {formatShortTime(b.patient.lastSuccessfulCheckInAt)}
                            </td>
                            <td className="py-3 text-right">
                              <button
                                type="button"
                                onClick={() => openPatientDetail(b.patient.id)}
                                className="px-3 py-1.5 text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 rounded-lg hover:bg-sky-100 whitespace-nowrap"
                              >
                                Review
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredPatients.length === 0 && (
                        <tr>
                          <td colSpan={8} className="py-6 text-center text-slate-500">
                            No patients match this filter.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {tab === 'patients' && selectedBundle && (
            <div className="space-y-6">
              {/* Patient selector strip */}
              <div className="flex flex-wrap items-center gap-2 no-print">
                {data.patients.map((b) => (
                  <button
                    key={b.patient.id}
                    type="button"
                    onClick={() => setSelectedPatientId(b.patient.id)}
                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                      selectedBundle.patient.id === b.patient.id
                        ? 'bg-sky-700 text-white border-sky-700'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <span>{b.patient.name}</span>
                    <span className="opacity-75">· {b.patient.currentRiskLevel}</span>
                  </button>
                ))}
              </div>

              {/* Patient Summary Header */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 print-clean">
                <div className="flex items-center gap-4">
                  <AvatarImage src={selectedBundle.patient.avatarUrl} alt={selectedBundle.patient.name} size="xl" />
                  <div>
                    <h1 className="text-xl font-bold text-slate-900">{selectedBundle.patient.name}</h1>
                    <p className="text-sm text-slate-600 mt-0.5">
                      {selectedBundle.patient.patientCode} · {selectedBundle.patient.age} yrs ·{' '}
                      {selectedBundle.patient.phone}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      {selectedBundle.surgery?.surgeryType} · Day {selectedBundle.metrics.recoveryDay} ·
                      Emergency contact: {selectedBundle.patient.emergencyContactName} (
                      {selectedBundle.patient.emergencyContactPhone})
                    </p>
                  </div>
                </div>
                <div className="flex flex-col md:items-end gap-2">
                  <RiskIndicator level={selectedBundle.patient.currentRiskLevel} />
                  {selectedBundle.patient.riskOverrideByDoctor && (
                    <p className="text-[11px] text-slate-500">
                      Overridden by {selectedBundle.patient.riskOverrideByDoctor.doctorName}
                    </p>
                  )}
                </div>
              </div>

              {/* Pending plans waiting doctor verification */}
              {selectedBundle.pendingPlans.length > 0 && (
                <section className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-3 no-print">
                  <h2 className="text-sm font-semibold text-amber-950">
                    Plans Pending Doctor Verification ({selectedBundle.pendingPlans.length})
                  </h2>
                  {selectedBundle.pendingPlans.map((plan) => (
                    <div
                      key={plan.id}
                      className="bg-white border border-amber-200 rounded-lg p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <p className="text-sm font-semibold text-slate-900">{plan.title}</p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Status: {plan.status.replace('_', ' ')} ·{' '}
                          {plan.clarificationNotes.length} clarification note(s)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => approvePlan(plan.id)}
                        className="px-4 py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg whitespace-nowrap shrink-0"
                      >
                        Approve &amp; Activate Plan
                      </button>
                    </div>
                  ))}
                </section>
              )}

              {/* Pain & Temperature Charts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <section className="bg-white border border-slate-200 rounded-xl p-5">
                  <h2 className="text-sm font-semibold text-slate-900 mb-3">
                    Pain Score Trend (Patient-Reported, 0–10)
                  </h2>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart
                        data={selectedBundle.checkIns
                          .slice()
                          .reverse()
                          .map((c) => ({
                            day: `Day ${c.recoveryDay}`,
                            pain: c.answers.painLevel,
                          }))}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="day" tick={{ fontSize: 12 }} />
                        <YAxis domain={[0, 10]} ticks={[0, 2, 4, 6, 8, 10]} tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Line
                          type="monotone"
                          dataKey="pain"
                          stroke="#0369a1"
                          strokeWidth={2.5}
                          dot={{ r: 4 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="bg-white border border-slate-200 rounded-xl p-5">
                  <h2 className="text-sm font-semibold text-slate-900 mb-3">
                    Temperature Trend (Patient-Reported, °C)
                  </h2>
                  <div className="h-56 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart
                        data={selectedBundle.checkIns
                          .slice()
                          .reverse()
                          .filter((c) => typeof c.answers.temperatureC === 'number')
                          .map((c) => ({
                            day: `Day ${c.recoveryDay}`,
                            temp: c.answers.temperatureC,
                          }))}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="day" tick={{ fontSize: 12 }} />
                        <YAxis domain={[36, 40]} tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Line
                          type="monotone"
                          dataKey="temp"
                          stroke="#0d9488"
                          strokeWidth={2.5}
                          dot={{ r: 4 }}
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              </div>

              {/* Conditions, Medications & Clinical Controls */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5 space-y-5">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 mb-2">
                      Medical Conditions &amp; Active Medications
                    </h2>
                    <div className="space-y-1.5 mb-4">
                      {selectedBundle.conditions.map((c) => (
                        <p key={c.id} className="text-xs text-slate-700">
                          <strong>{c.conditionName}</strong> ({c.severity}) — {c.managementNotes}
                        </p>
                      ))}
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 text-slate-500">
                            <th className="py-2 pr-3 font-medium">Medication</th>
                            <th className="py-2 pr-3 font-medium">Dosage</th>
                            <th className="py-2 pr-3 font-medium">Timing</th>
                            <th className="py-2 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedBundle.medications.map((m) => (
                            <tr key={m.id} className="border-b border-slate-100">
                              <td className="py-2 pr-3 font-medium text-slate-900">{m.name}</td>
                              <td className="py-2 pr-3 font-mono tabular-nums">{m.dosage}</td>
                              <td className="py-2 pr-3 font-mono">{m.timing.join(', ')}</td>
                              <td className="py-2">
                                {m.verifiedByDoctor ? 'Verified' : 'Held / Unverified'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Check-in History distinguishing source */}
                  <div className="border-t border-slate-100 pt-4">
                    <h3 className="text-sm font-semibold text-slate-900 mb-2">
                      Daily Check-in History (Patient-Reported Observations)
                    </h3>
                    <div className="space-y-3">
                      {selectedBundle.checkIns.map((ci) => (
                        <div key={ci.id} className="border border-slate-200 rounded-lg p-3.5 text-xs space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              Day {ci.recoveryDay} · {formatShortTime(ci.timestamp)} ·{' '}
                              <span className="font-normal text-slate-500">Patient-reported</span>
                            </span>
                            <RiskIndicator level={ci.riskClassification} compact />
                          </div>
                          <p className="text-slate-700 font-mono tabular-nums">
                            Pain {ci.answers.painLevel}/10 · Temp{' '}
                            {ci.answers.temperatureC ? `${ci.answers.temperatureC}°C` : 'N/A'} ·
                            Swelling: {ci.answers.hasSwelling ? 'Yes' : 'No'} · Redness:{' '}
                            {ci.answers.woundRedness ? 'Yes' : 'No'} · Discharge:{' '}
                            {ci.answers.unusualDischargeOrBleeding ? 'Yes' : 'No'}
                          </p>
                          {ci.answers.freeTextNotes && (
                            <p className="text-slate-600">Note: &ldquo;{ci.answers.freeTextNotes}&rdquo;</p>
                          )}
                          {ci.aiSummary && (
                            <p className="text-sky-900 bg-sky-50 border border-sky-100 rounded p-2">
                              AI explanation: {ci.aiSummary}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Clinician Confirmed Notes */}
                  <div className="border-t border-slate-100 pt-4">
                    <h3 className="text-sm font-semibold text-slate-900 mb-2">
                      Clinician-Confirmed Notes
                    </h3>
                    <div className="space-y-2">
                      {selectedBundle.notes.map((n) => (
                        <div key={n.id} className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
                          <p className="text-slate-900 font-medium">
                            {n.doctorName} · {n.observationType.replace('_', ' ')} ·{' '}
                            <span className="font-normal text-slate-500">
                              {formatShortTime(n.createdAt)}
                            </span>
                          </p>
                          <p className="text-slate-700 mt-1">{n.content}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </section>

                {/* Right Action Column */}
                <div className="space-y-4 no-print">
                  <form
                    onSubmit={(e) => handleAddNote(e, selectedBundle.patient.id)}
                    className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
                  >
                    <h3 className="text-sm font-semibold text-slate-900">Add Clinical Note</h3>
                    <select
                      aria-label="Observation type"
                      value={noteType}
                      onChange={(e) =>
                        setNoteType(
                          e.target.value as 'clinician_confirmed' | 'care_instruction' | 'follow_up_call'
                        )
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                    >
                      <option value="clinician_confirmed">Clinician-confirmed observation</option>
                      <option value="care_instruction">New care instruction</option>
                      <option value="follow_up_call">Follow-up call log</option>
                    </select>
                    <textarea
                      rows={3}
                      required
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      placeholder="Record clinical review or patient call summary..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      className="w-full py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
                    >
                      Save Note
                    </button>
                  </form>

                  <form
                    onSubmit={(e) => handleOverrideRisk(e, selectedBundle.patient.id)}
                    className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
                  >
                    <h3 className="text-sm font-semibold text-slate-900">
                      Override Risk Classification
                    </h3>
                    <select
                      aria-label="Risk override level"
                      value={overrideLevel}
                      onChange={(e) => setOverrideLevel(e.target.value as RiskLevel)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                    >
                      <option value="GREEN">GREEN · Normal monitoring</option>
                      <option value="YELLOW">YELLOW · Needs attention</option>
                      <option value="RED">RED · Urgent review</option>
                    </select>
                    <input
                      required
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Reason for clinician override"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                    <button
                      type="submit"
                      className="w-full py-2 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-300 hover:bg-slate-200 rounded-lg"
                    >
                      Apply Clinician Override
                    </button>
                  </form>

                  <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900">Contact / Send Reminder</h3>
                    <select
                      aria-label="Notification channel"
                      value={reminderChannel}
                      onChange={(e) => setReminderChannel(e.target.value as 'in_app' | 'email' | 'sms')}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                    >
                      <option value="in_app">In-app notification</option>
                      <option value="email">Email (requires webhook)</option>
                      <option value="sms">SMS (requires webhook)</option>
                    </select>
                    <textarea
                      rows={2}
                      value={reminderText}
                      onChange={(e) => setReminderText(e.target.value)}
                      placeholder="Write a gentle message for the patient..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => handleSendReminder(selectedBundle.patient.id)}
                      className="w-full py-2 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                    >
                      Send Message
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'alerts' && (
            <div className="space-y-4">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Smart Healthcare Alerts</h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  Review, acknowledge, escalate, and resolve demo warning-sign and non-response alerts.
                </p>
              </div>
              <div className="space-y-3">
                {data.alerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <RiskIndicator level={alert.riskCategory} compact />
                        <span className="text-sm font-semibold text-slate-900">
                          {alert.patientName} ({alert.patientCode})
                        </span>
                        <span className="text-xs text-slate-500">
                          · {alert.surgeryType} · {formatShortTime(alert.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm text-slate-800">{alert.reason}</p>
                      <p className="text-xs text-slate-600">
                        <strong>Recommended action:</strong> {alert.recommendedNextAction}
                      </p>
                      <p className="text-xs text-slate-500">
                        Reported: {alert.reportedSymptoms.join(' · ')} · Status:{' '}
                        <strong>{formatAlertStatus(alert.status)}</strong>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {alert.status !== 'resolved' && (
                        <>
                          {alert.status === 'new' && (
                            <button
                              type="button"
                              onClick={() => updateAlertStatus(alert, 'acknowledged')}
                              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
                            >
                              Acknowledge
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => updateAlertStatus(alert, 'contacting')}
                            className="px-3 py-1.5 text-xs font-medium border border-sky-200 bg-sky-50 text-sky-800 rounded-lg hover:bg-sky-100"
                          >
                            Contacting
                          </button>
                          <button
                            type="button"
                            onClick={() => updateAlertStatus(alert, 'resolved')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Resolve
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => openPatientDetail(alert.patientId)}
                        className="px-3 py-1.5 text-xs font-medium text-sky-800 hover:underline"
                      >
                        Patient Profile
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'analytics' && (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Recovery Analytics</h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  Comparing medication adherence, check-in completion, and latest patient-reported pain scores.
                </p>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <section className="bg-white border border-slate-200 rounded-xl p-5">
                  <h2 className="text-sm font-semibold text-slate-900 mb-4">
                    Adherence &amp; Check-in Completion (%)
                  </h2>
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analyticsComparison}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Bar dataKey="adherence" name="Med Adherence %" fill="#0d9488" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="checkInRate" name="Check-in %" fill="#0369a1" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>

                <section className="bg-white border border-slate-200 rounded-xl p-5">
                  <h2 className="text-sm font-semibold text-slate-900 mb-4">
                    Latest Pain Scores (0–10 Scale)
                  </h2>
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analyticsComparison}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                        <YAxis domain={[0, 10]} ticks={[0, 2, 4, 6, 8, 10]} tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Bar dataKey="latestPain" name="Latest Pain Score" fill="#dc2626" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </section>
              </div>
            </div>
          )}

          {tab === 'conflicts' && (
            <div className="space-y-5">
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Clinical Instruction Conflicts</h1>
                <p className="text-sm text-slate-600 mt-0.5">
                  Conflicting multi-condition instructions are held inactive until explicitly resolved
                  by a physician.
                </p>
              </div>

              <div className="space-y-3">
                {data.conflicts.map((conflict) => (
                  <div key={conflict.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs text-slate-500 capitalize">
                          {conflict.patientName} · {conflict.category.replace('_', ' ')} ·{' '}
                          {conflict.severity} severity
                        </p>
                        <h2 className="text-base font-semibold text-slate-900 mt-0.5">
                          {conflict.title}
                        </h2>
                      </div>
                      <span
                        className={`text-xs font-medium px-2.5 py-1 rounded-md border whitespace-nowrap ${
                          conflict.status === 'resolved'
                            ? 'bg-teal-50 text-teal-800 border-teal-200'
                            : 'bg-amber-50 text-amber-900 border-amber-200'
                        }`}
                      >
                        {conflict.status === 'resolved'
                          ? 'Resolved'
                          : conflict.status === 'clarification_sent'
                            ? 'Clarification Sent'
                            : 'Open · Blocks Activation'}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700 leading-relaxed">{conflict.description}</p>
                    <p className="text-xs text-slate-600">
                      <strong>Sources:</strong> {conflict.conflictingSources.join(' · ')}
                    </p>
                    <p className="text-xs text-sky-900 bg-sky-50 border border-sky-100 rounded-lg p-3">
                      <strong>Clarification request:</strong> {conflict.clarificationRequest}
                    </p>
                    {conflict.status !== 'resolved' && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {conflict.status === 'open' && (
                          <button
                            type="button"
                            onClick={() =>
                              updateConflict(
                                conflict,
                                'clarification_sent',
                                'Clarification requested from discharging specialist.'
                              )
                            }
                            className="px-3.5 py-1.5 text-xs font-medium border border-slate-300 rounded-lg hover:bg-slate-50"
                          >
                            Request Clarification
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            updateConflict(
                              conflict,
                              'resolved',
                              'Reviewed and harmonized by Dr. Priya Sharma.'
                            )
                          }
                          className="px-3.5 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                        >
                          Mark Resolved
                        </button>
                      </div>
                    )}
                    {conflict.resolutionNote && conflict.status === 'resolved' && (
                      <p className="text-xs text-teal-800">
                        Resolution: {conflict.resolutionNote} ({conflict.resolvedByDoctorName})
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'reports' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 no-print">
                <div>
                  <h1 className="text-2xl font-bold text-slate-900">Recovery Summary Reports</h1>
                  <p className="text-sm text-slate-600 mt-0.5">
                    Clearly distinguishes patient-reported check-in logs from clinician-confirmed notes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  Print / Save as PDF
                </button>
              </div>
              <div className="space-y-4">
                {data.patients.map((b) => {
                  const latest = b.checkIns[0];
                  return (
                    <section key={b.patient.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 print-clean">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <div>
                          <h2 className="text-lg font-semibold text-slate-900">
                            {b.patient.name} ({b.patient.patientCode})
                          </h2>
                          <p className="text-xs text-slate-500">
                            {b.surgery?.surgeryType} · Post-op Day {b.metrics.recoveryDay}
                          </p>
                        </div>
                        <RiskIndicator level={b.patient.currentRiskLevel} compact />
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                        <div>
                          <p className="text-slate-500">Med Adherence</p>
                          <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                            {b.metrics.medicationAdherencePct}%
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Check-in Rate</p>
                          <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                            {b.metrics.checkInCompletionPct}%
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Latest Pain (Reported)</p>
                          <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                            {latest ? `${latest.answers.painLevel}/10` : 'N/A'}
                          </p>
                        </div>
                        <div>
                          <p className="text-slate-500">Active Alerts</p>
                          <p className="text-base font-bold font-mono tabular-nums text-slate-900">
                            {b.alerts.filter((a) => a.status !== 'resolved').length}
                          </p>
                        </div>
                      </div>
                      <p className="text-xs text-slate-600 pt-1">
                        <strong>Clinician-confirmed notes:</strong>{' '}
                        {b.notes[0]?.content ?? 'No clinician-confirmed observation logged yet.'}
                      </p>
                    </section>
                  );
                })}
              </div>
            </div>
          )}

          {tab === 'settings' && (
            <div className="max-w-xl bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <h1 className="text-xl font-bold text-slate-900">Care Team Settings</h1>
              <div className="space-y-2 text-sm text-slate-700">
                <p>
                  <strong>Clinician:</strong> {user.name}
                </p>
                <p>
                  <strong>Hospital:</strong> {data.doctor?.hospital}
                </p>
                <p>
                  <strong>Notification Channels:</strong> In-app alerts are active. External Email and
                  SMS delivery can be enabled by configuring <code>EMAIL_PROVIDER_WEBHOOK_URL</code>{' '}
                  and <code>SMS_PROVIDER_WEBHOOK_URL</code> in the server environment.
                </p>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
