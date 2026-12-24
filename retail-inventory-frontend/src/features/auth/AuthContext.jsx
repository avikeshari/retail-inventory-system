import React from 'react';
import { authApi } from '../../shared/api/client';

const AuthContext = React.createContext(null);
export function AuthProvider({ children }) {
  const [session, setSession] = React.useState(null);
  const [checking, setChecking] = React.useState(true);

  React.useEffect(() => {
    let active = true;
    authApi.me().then(result => {
      if (active) setSession(result?.data || null);
    }).catch(() => {
      if (active) setSession(null);
    }).finally(() => {
      if (active) setChecking(false);
    });
    return () => { active = false; };
  }, []);

  const value = React.useMemo(() => ({
    session,
    checking,
    acceptSession: result => setSession(result?.data || result || null),
    async signOut() {
      try { await authApi.logout(); } finally { setSession(null); }
    }
  }), [session, checking]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const value = React.useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
