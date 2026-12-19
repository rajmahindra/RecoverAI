import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bell,
  LogOut,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type {
  AlertItem,
  AppSettings,
  AuditLog,
  NotificationItem,
  User,
  UserRole,
} from '../../types/clinical';
import { apiRequest } from '../../lib/api';
import { formatAlertStatus, formatShortTime, RiskIndicator } from '../ui/SharedUI';

interface AdminOverview {
  users: User[];
  patientsCount: number;
  doctorsCount: number;
  alerts: AlertItem[];
  notifications: NotificationItem[];
  auditLogs: AuditLog[];
  settings: AppSettings;
}

type AdminTab = 'overview' | 'users' | 'audit' | 'settings';

export function AdminPortal({
  user,
  onSignOut,
}: {
  user: User;
  onSignOut: () => void;
}) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [firstRemMin, setFirstRemMin] = useState(1560);
  const [secondRemMin, setSecondRemMin] = useState(1920);
  const [escMin, setEscMin] = useState(2400);
  const [emergencyPhone, setEmergencyPhone] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiRequest<AdminOverview>('/api/admin/overview');
      setData(res);
      setFirstRemMin(res.settings.nonResponseFirstReminderMinutes);
      setSecondRemMin(res.settings.nonResponseSecondReminderMinutes);
      setEscMin(res.settings.nonResponseEscalationMinutes);
      setEmergencyPhone(res.settings.emergencyPhoneLabel);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleUserActive(target: User) {
    try {
      await apiRequest(`/api/admin/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: !target.active }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account.');
    }
  }

  async function changeUserRole(target: User, role: UserRole) {
    try {
      await apiRequest(`/api/admin/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavedMsg(null);
    try {
      await apiRequest('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          nonResponseFirstReminderMinutes: Number(firstRemMin),
          nonResponseSecondReminderMinutes: Number(secondRemMin),
          nonResponseEscalationMinutes: Number(escMin),
          emergencyPhoneLabel: emergencyPhone,
        }),
      });
      setSavedMsg('System escalation settings updated.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    }
  }

  if (loading || !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8 text-sm text-slate-600">
        {error ? error : 'Loading administrator console...'}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      <aside className="lg:w-64 lg:shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col">
        <div className="p-5 border-b border-slate-100">
          <span className="text-base font-bold text-sky-900 block">Home Alone After Surgery</span>
          <p className="text-xs text-slate-500 mt-0.5">Administrator Console</p>
        </div>
        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {[
            { id: 'overview' as AdminTab, label: 'Overview', icon: ShieldCheck },
            { id: 'users' as AdminTab, label: 'Accounts & Roles', icon: Users },
            { id: 'audit' as AdminTab, label: 'Audit Logs', icon: Activity },
            { id: 'settings' as AdminTab, label: 'Settings', icon: Settings },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm font-medium whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-sky-50 text-sky-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {item.label}
              </button>
            );
          })}
        </nav>
        <div className="mt-auto p-4 border-t border-slate-100 space-y-2 hidden lg:block">
          <p className="text-xs font-semibold text-slate-900">{user.name}</p>
          <p className="text-[11px] text-slate-500">{user.email}</p>
          <button
            type="button"
            onClick={onSignOut}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 space-y-6">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-bold text-slate-900">
            {tab === 'overview'
              ? 'System Overview'
              : tab === 'users'
                ? 'Accounts & Permissions'
                : tab === 'audit'
                  ? 'Activity & Audit Logs'
                  : 'Application Settings'}
          </h1>
          <button
            type="button"
            onClick={onSignOut}
            className="lg:hidden px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 bg-white rounded-lg"
          >
            Sign Out
          </button>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {tab === 'overview' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">Total Accounts</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {data.users.length}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">Patients Monitored</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-sky-900 mt-1">
                  {data.patientsCount}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">Open Alerts</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1">
                  {data.alerts.filter((a) => a.status !== 'resolved').length}
                </p>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <p className="text-xs text-slate-500">Audit Events</p>
                <p className="text-2xl font-bold font-mono tabular-nums text-teal-800 mt-1">
                  {data.auditLogs.length}
                </p>
              </div>
            </div>

            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Bell className="h-4 w-4 text-sky-700" aria-hidden="true" />
                Recent Alerts &amp; Notifications
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-3 font-medium">Patient</th>
                      <th className="py-2 pr-3 font-medium">Risk</th>
                      <th className="py-2 pr-3 font-medium">Reason</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.alerts.slice(0, 8).map((a) => (
                      <tr key={a.id} className="border-b border-slate-100">
                        <td className="py-2.5 pr-3 font-medium text-slate-900">{a.patientName}</td>
                        <td className="py-2.5 pr-3"><RiskIndicator level={a.riskCategory} compact /></td>
                        <td className="py-2.5 pr-3 text-slate-600 max-w-sm truncate">{a.reason}</td>
                        <td className="py-2.5 pr-3 text-slate-700">{formatAlertStatus(a.status)}</td>
                        <td className="py-2.5 font-mono tabular-nums text-slate-500">{formatShortTime(a.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {tab === 'users' && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Name</th>
                  <th className="py-2.5 pr-4 font-medium">Email</th>
                  <th className="py-2.5 pr-4 font-medium">Role</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.users.map((u) => (
                  <tr key={u.id} className="border-b border-slate-100">
                    <td className="py-3 pr-4 font-medium text-slate-900">
                      {u.name}{' '}
                      {u.isDemo && <span className="text-[11px] font-normal text-slate-400">· Demo</span>}
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-600 font-mono">{u.email}</td>
                    <td className="py-3 pr-4">
                      <select
                        aria-label={`Role for ${u.name}`}
                        value={u.role}
                        onChange={(e) => changeUserRole(u, e.target.value as UserRole)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="patient">patient</option>
                        <option value="doctor">doctor</option>
                        <option value="admin">admin</option>
                      </select>
                    </td>
                    <td className="py-3 pr-4 text-xs text-slate-700">
                      {u.active ? 'Active' : 'Disabled'}
                    </td>
                    <td className="py-3">
                      <button
                        type="button"
                        onClick={() => toggleUserActive(u)}
                        className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded hover:bg-slate-50"
                      >
                        {u.active ? 'Disable' : 'Enable'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {tab === 'audit' && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Timestamp</th>
                  <th className="py-2 pr-3 font-medium">Actor</th>
                  <th className="py-2 pr-3 font-medium">Action</th>
                  <th className="py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody>
                {data.auditLogs.map((log) => (
                  <tr key={log.id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {formatShortTime(log.timestamp)}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-slate-900 whitespace-nowrap">
                      {log.actorName} · {log.actorRole}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-sky-800 whitespace-nowrap">{log.action}</td>
                    <td className="py-2.5 text-slate-600">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {tab === 'settings' && (
          <form
            onSubmit={saveSettings}
            className="max-w-xl bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="space-y-2 border-b border-slate-100 pb-4 text-xs text-slate-600">
              <p>
                <strong>Demo Mode:</strong> {data.settings.demoMode ? 'Enabled' : 'Disabled'}
              </p>
              <p>
                <strong>Email Webhook Provider:</strong>{' '}
                {data.settings.emailProviderConfigured
                  ? 'Configured'
                  : 'Not configured (set EMAIL_PROVIDER_WEBHOOK_URL in environment)'}
              </p>
              <p>
                <strong>SMS Webhook Provider:</strong>{' '}
                {data.settings.smsProviderConfigured
                  ? 'Configured'
                  : 'Not configured (set SMS_PROVIDER_WEBHOOK_URL in environment)'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="s-r1" className="block text-xs font-medium text-slate-700 mb-1">
                  1st Reminder (min)
                </label>
                <input
                  id="s-r1"
                  type="number"
                  value={firstRemMin}
                  onChange={(e) => setFirstRemMin(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="s-r2" className="block text-xs font-medium text-slate-700 mb-1">
                  2nd Reminder (min)
                </label>
                <input
                  id="s-r2"
                  type="number"
                  value={secondRemMin}
                  onChange={(e) => setSecondRemMin(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="s-esc" className="block text-xs font-medium text-slate-700 mb-1">
                  Escalation (min)
                </label>
                <input
                  id="s-esc"
                  type="number"
                  value={escMin}
                  onChange={(e) => setEscMin(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <div>
              <label htmlFor="s-em" className="block text-xs font-medium text-slate-700 mb-1">
                Emergency Contact Guidance Label
              </label>
              <input
                id="s-em"
                value={emergencyPhone}
                onChange={(e) => setEmergencyPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            {savedMsg && <p className="text-xs font-medium text-teal-800">{savedMsg}</p>}
            <button
              type="submit"
              className="px-5 py-2.5 text-sm font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
            >
              Save Settings
            </button>
          </form>
        )}
      </main>
    </div>
  );
}
