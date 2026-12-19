import { useEffect, useState } from 'react';
import type { User } from './types/clinical';
import { apiRequest, setAuthToken } from './lib/api';
import { AuthScreen } from './components/AuthScreen';
import { PatientPortal } from './components/patient/PatientPortal';
import { DoctorPortal } from './components/doctor/DoctorPortal';
import { AdminPortal } from './components/admin/AdminPortal';

interface SessionState {
  user: User;
  patientId: string | null;
  doctorId: string | null;
}

export default function App() {
  const [session, setSession] = useState<SessionState | null>(null);
  const [booting, setBooting] = useState(false);

  // Support ?autostart=1 to open straight into the primary demo workspace
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const targetUser =
        params.get('role') === 'doctor'
          ? 'user-doctor-sharma'
          : params.get('role') === 'admin'
            ? 'user-admin-demo'
            : 'user-patient-meera';
      setBooting(true);
      apiRequest<{ token: string; user: User; patientId: string | null; doctorId: string | null }>(
        '/api/auth/demo-login',
        {
          method: 'POST',
          body: JSON.stringify({ userId: targetUser }),
        }
      )
        .then((res) => {
          setAuthToken(res.token);
          setSession({ user: res.user, patientId: res.patientId, doctorId: res.doctorId });
        })
        .catch(() => {
          // Fall back cleanly to AuthScreen
        })
        .finally(() => setBooting(false));
    }
  }, []);

  function handleAuthenticated(auth: {
    token: string;
    user: User;
    patientId: string | null;
    doctorId: string | null;
  }) {
    setAuthToken(auth.token);
    setSession({ user: auth.user, patientId: auth.patientId, doctorId: auth.doctorId });
  }

  function handleSignOut() {
    setAuthToken(null);
    setSession(null);
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8 text-sm text-slate-600">
        Opening workspace...
      </div>
    );
  }

  if (!session) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  if (session.user.role === 'doctor') {
    return <DoctorPortal user={session.user} onSignOut={handleSignOut} />;
  }

  if (session.user.role === 'admin') {
    return <AdminPortal user={session.user} onSignOut={handleSignOut} />;
  }

  return (
    <PatientPortal
      user={session.user}
      patientId={session.patientId ?? 'pat-meera'}
      onSignOut={handleSignOut}
    />
  );
}
