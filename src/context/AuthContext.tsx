import React, { createContext, useContext, useEffect, useState } from 'react';
import { AdminUser } from '../types';
import { api, ApiError } from '../services/api';

interface AuthContextValue {
  adminUser: AdminUser | null;
  isAuthenticated: boolean;
  /** True until the server has told us whether this browser is logged in. */
  isCheckingSession: boolean;
  /** True if we could not reach the server, so we do not know whether the login is valid. */
  sessionError: boolean;
  retrySessionCheck: () => void;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [sessionError, setSessionError] = useState(false);
  const [attempt, setAttempt] = useState(0); // goes up by one on each "Try again"

  // When the website loads, ask the server whether this browser is already logged in.
  useEffect(() => {
    let ignore = false; // set on cleanup, so a late answer is ignored
    api
      .get<{ user: AdminUser }>('/auth/me')
      .then((data) => {
        if (ignore) return;
        setAdminUser(data.user);
        setSessionError(false);
      })
      .catch((error) => {
        if (ignore) return;
        setAdminUser(null);
        // 401 means "not logged in". Anything else means we could not find out.
        setSessionError(!(error instanceof ApiError && error.status === 401));
      })
      .finally(() => {
        if (!ignore) setIsCheckingSession(false);
      });
    return () => {
      ignore = true;
    };
  }, [attempt]);

  const retrySessionCheck = () => {
    setSessionError(false);
    setIsCheckingSession(true);
    setAttempt((count) => count + 1);
  };

  const login = async (email: string, password: string) => {
    try {
      const data = await api.post<{ user: AdminUser }>('/auth/login', { email, password });
      setAdminUser(data.user);
      setSessionError(false);
      return { success: true };
    } catch (error) {
      const message =
        error instanceof ApiError ? error.message : 'Login failed. Please try again.';
      return { success: false, error: message };
    }
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Even if the request fails, forget the user in this browser.
    }
    setAdminUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        adminUser,
        isAuthenticated: !!adminUser,
        isCheckingSession,
        sessionError,
        retrySessionCheck,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextValue => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
};