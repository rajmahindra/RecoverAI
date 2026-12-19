import { useEffect, useState } from 'react';
import { ArrowRight, HeartHandshake, ShieldCheck, Stethoscope, UserCog } from 'lucide-react';
import type { RiskLevel, SupportedLanguage, User, UserRole } from '../types/clinical';
import { SUPPORTED_LANGUAGES } from '../utils/clinicalRules';
import { apiRequest } from '../lib/api';
import { AvatarImage, RiskIndicator } from './ui/SharedUI';

interface DemoAccountCard {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatarUrl?: string;
  preferredLanguage: SupportedLanguage;
  patientId?: string;
  subtitle: string;
  riskLevel?: RiskLevel;
}

interface AuthResponse {
  token: string;
  user: User;
  patientId: string | null;
  doctorId: string | null;
}

export function AuthScreen({
  onAuthenticated,
}: {
  onAuthenticated: (auth: AuthResponse) => void;
}) {
  const [mode, setMode] = useState<'demo' | 'login' | 'register'>('demo');
  const [demoAccounts, setDemoAccounts] = useState<DemoAccountCard[]>([]);
  const [demoMode, setDemoMode] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [heroFailed, setHeroFailed] = useState(false);

  // Login form state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Register form state
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regSurgery, setRegSurgery] = useState('');
  const [regDate, setRegDate] = useState(new Date().toISOString().slice(0, 10));
  const [regLang, setRegLang] = useState<SupportedLanguage>('en');
  const [regConsent, setRegConsent] = useState(false);

  useEffect(() => {
    apiRequest<{ demoMode: boolean; accounts: DemoAccountCard[] }>('/api/auth/demo-accounts')
      .then((res) => {
        setDemoMode(res.demoMode);
        setDemoAccounts(res.accounts);
        if (!res.demoMode) setMode('login');
      })
      .catch(() => {
        setError('Unable to reach care server. Please refresh in a moment.');
      });
  }, []);

  async function handleDemoLogin(userId: string) {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<AuthResponse>('/api/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({ userId }),
      });
      onAuthenticated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo session.');
    } finally {
      setLoading(false);
    }
  }

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<AuthResponse>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      onAuthenticated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleRegister(e: React.FormEvent) {
    e.preventDefault();
    if (!regConsent) {
      setError('Please confirm your care monitoring consent to register.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<AuthResponse>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: regName,
          email: regEmail,
          password: regPassword,
          phone: regPhone,
          surgeryType: regSurgery,
          surgeryDate: regDate,
          preferredLanguage: regLang,
          consentAccepted: true,
        }),
      });
      onAuthenticated(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Bar Contract: single-line wordmark + simple links + primary action */}
      <header className="w-full bg-white border-b border-slate-200 px-6 lg:px-10 py-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-8">
          <span className="text-lg font-bold tracking-tight text-sky-900 whitespace-nowrap shrink-0">
            Home Alone After Surgery
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setMode('demo')}
              className="hover:text-sky-800 transition-colors whitespace-nowrap shrink-0"
            >
              Demo Workspaces
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className="hover:text-sky-800 transition-colors whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className="hover:text-sky-800 transition-colors whitespace-nowrap shrink-0"
            >
              Register Patient
            </button>
          </nav>
          <button
            type="button"
            onClick={() =>
              demoAccounts.length > 0 ? handleDemoLogin('user-doctor-sharma') : setMode('login')
            }
            disabled={loading}
            className="px-4 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {demoAccounts.length > 0 ? 'Open Doctor View' : 'Sign In'}
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-6 lg:px-10 py-10 lg:py-14">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Auth & Role Workspace Selection */}
          <section className="lg:col-span-7 flex flex-col justify-center">
            <div className="mb-6">
              <p className="text-xs font-medium text-teal-700 mb-2">
                Post-Discharge Monitoring · Multilingual Care · Fictional Demo Mode
              </p>
              <h1
                className="text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight leading-tight max-w-2xl"
                style={{ textWrap: 'balance' }}
              >
                Recovery doesn&apos;t end at hospital discharge.
              </h1>
              <p className="mt-3 text-base text-slate-600 leading-relaxed max-w-xl">
                Turn hospital discharge papers into a verified daily care schedule with gentle
                multilingual check-ins, clinician-approved warning alerts, and continuous doctor
                oversight at home.
              </p>
            </div>

            {/* Mode Switcher */}
            <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit mb-6">
              {demoMode && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('demo');
                    setError(null);
                  }}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    mode === 'demo'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Explore Demo Accounts
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'login'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  mode === 'register'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                New Patient
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            {mode === 'demo' && demoMode && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Choose a fictional demo account
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      No real patient information is used. Alerts shown are simulated demo records.
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {demoAccounts.map((acc) => (
                    <button
                      key={acc.id}
                      type="button"
                      disabled={loading}
                      onClick={() => handleDemoLogin(acc.id)}
                      className="w-full text-left flex items-center justify-between gap-4 p-3 rounded-lg border border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 transition-colors focus-visible:outline-2 focus-visible:outline-sky-600 disabled:opacity-60"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {acc.avatarUrl ? (
                          <AvatarImage src={acc.avatarUrl} alt={acc.name} size="md" />
                        ) : (
                          <div className="h-10 w-10 shrink-0 rounded-full border border-slate-200 bg-slate-100 flex items-center justify-center text-slate-700">
                            {acc.role === 'doctor' ? (
                              <Stethoscope className="h-5 w-5" aria-hidden="true" />
                            ) : acc.role === 'admin' ? (
                              <UserCog className="h-5 w-5" aria-hidden="true" />
                            ) : (
                              <HeartHandshake className="h-5 w-5" aria-hidden="true" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                            <span className="truncate">{acc.name}</span>
                            <span className="text-xs font-normal text-slate-500 capitalize">
                              · {acc.role}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 truncate mt-0.5">{acc.subtitle}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {acc.riskLevel && <RiskIndicator level={acc.riskLevel} compact />}
                        <ArrowRight className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      </div>
                    </button>
                  ))}
                  {demoAccounts.length === 0 && (
                    <div className="py-6 text-center text-sm text-slate-500">
                      Loading fictional demo accounts...
                    </div>
                  )}
                </div>
              </div>
            )}

            {mode === 'login' && (
              <form
                onSubmit={handleLogin}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-lg"
              >
                <h2 className="text-base font-semibold text-slate-900">
                  Sign in with your account
                </h2>
                <div>
                  <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 mb-1">
                    Email address
                  </label>
                  <input
                    id="login-email"
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
                <div>
                  <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 mb-1">
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-sky-700 hover:bg-sky-800 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60"
                >
                  {loading ? 'Signing in...' : 'Sign In'}
                </button>
              </form>
            )}

            {mode === 'register' && (
              <form
                onSubmit={handleRegister}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 max-w-xl"
              >
                <h2 className="text-base font-semibold text-slate-900">
                  Register a new patient recovery profile
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="reg-name" className="block text-xs font-medium text-slate-700 mb-1">
                      Full name
                    </label>
                    <input
                      id="reg-name"
                      required
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-phone" className="block text-xs font-medium text-slate-700 mb-1">
                      Phone number
                    </label>
                    <input
                      id="reg-phone"
                      value={regPhone}
                      onChange={(e) => setRegPhone(e.target.value)}
                      placeholder="+91-..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="reg-email" className="block text-xs font-medium text-slate-700 mb-1">
                      Email address
                    </label>
                    <input
                      id="reg-email"
                      type="email"
                      required
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-password" className="block text-xs font-medium text-slate-700 mb-1">
                      Password (min 8 chars)
                    </label>
                    <input
                      id="reg-password"
                      type="password"
                      minLength={8}
                      required
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="sm:col-span-1">
                    <label htmlFor="reg-surgery" className="block text-xs font-medium text-slate-700 mb-1">
                      Surgery type
                    </label>
                    <input
                      id="reg-surgery"
                      required
                      value={regSurgery}
                      onChange={(e) => setRegSurgery(e.target.value)}
                      placeholder="e.g. Gallbladder"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-date" className="block text-xs font-medium text-slate-700 mb-1">
                      Surgery date
                    </label>
                    <input
                      id="reg-date"
                      type="date"
                      required
                      value={regDate}
                      onChange={(e) => setRegDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-sky-600"
                    />
                  </div>
                  <div>
                    <label htmlFor="reg-lang" className="block text-xs font-medium text-slate-700 mb-1">
                      Preferred language
                    </label>
                    <select
                      id="reg-lang"
                      value={regLang}
                      onChange={(e) => setRegLang(e.target.value as SupportedLanguage)}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-sky-600"
                    >
                      {SUPPORTED_LANGUAGES.map((l) => (
                        <option key={l.code} value={l.code}>
                          {l.label} ({l.nativeLabel})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <label className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={regConsent}
                    onChange={(e) => setRegConsent(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                  />
                  <span>
                    I understand this app supports post-surgery monitoring, does not replace
                    emergency medical care, and never changes prescriptions without doctor approval.
                  </span>
                </label>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-lg transition-colors disabled:opacity-60"
                >
                  {loading ? 'Creating profile...' : 'Create Patient Profile'}
                </button>
              </form>
            )}
          </section>

          {/* Right Editorial Photography */}
          <aside className="lg:col-span-5 flex flex-col">
            <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-sky-50 flex-1 min-h-[340px]">
              {!heroFailed ? (
                <img
                  src="/src/assets/images/hero_recovery_home_1797667919457.jpg"
                  alt="Calm sunlit home living room prepared for comfortable post-surgery recovery"
                  referrerPolicy="no-referrer"
                  onError={() => setHeroFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-sky-50 to-teal-50 p-8">
                  <HeartHandshake className="h-16 w-16 text-teal-600" aria-hidden="true" />
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 via-slate-900/20 to-transparent flex flex-col justify-end p-6">
                <div className="flex items-center gap-2 text-teal-200 text-xs font-medium mb-1.5">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Clinician-verified recovery plans</span>
                </div>
                <p className="text-white text-sm leading-relaxed">
                  Every extracted medication dose and multi-condition instruction requires doctor
                  approval before becoming active in a patient&apos;s daily schedule.
                </p>
              </div>
            </div>
          </aside>
        </div>

        {/* Full-width 4-column feature summary row */}
        <section className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 border-t border-slate-200 pt-8">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Discharge to daily plan</h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Upload PDFs, images, or text to extract medications, wound care, diet, and follow-up dates.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Five Indian &amp; English languages</h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Check-ins, translated plans, voice input, and read-aloud support in English, Telugu, Hindi, Tamil, and Kannada.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Safety-first warning alerts</h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Red-flag symptoms trigger immediate emergency guidance alongside doctor escalation without delay.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Silence &amp; conflict detection</h3>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Detects missed check-ins as unconfirmed status and pauses conflicting multi-condition instructions for review.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
