import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPost, ApiError } from '../lib/api';


export type AuthUser = {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  bio: string | null;
  status: string;
  createdAt: string;
  lastLoginAt: string | null;
  title: string;
  mustChangePassword: boolean;
  responsibilities: { label: string; isSupport: boolean }[];
  permissions: string[];
};

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: string) => boolean;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        const res = await apiGet<{ user: AuthUser }>('/api/auth/me');
        return res.user;
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 30000,
  });

  useEffect(() => {
    const onUnauthorized = () => {
      queryClient.setQueryData(['me'], null);
    };
    window.addEventListener('app:unauthorized', onUnauthorized);
    return () => window.removeEventListener('app:unauthorized', onUnauthorized);
  }, [queryClient]);

  const login = useCallback(
    async (email: string, password: string) => {
      const res = await apiPost<{ user: AuthUser }>('/api/auth/login', { email, password });
      queryClient.setQueryData(['me'], res.user);
      await queryClient.invalidateQueries();
      return res.user;
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await apiPost('/api/auth/logout');
    } catch {
      // La session serveur est peut-être déjà expirée.
    }
    queryClient.clear();
    queryClient.setQueryData(['me'], null);
  }, [queryClient]);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ['me'] });
  }, [queryClient]);

  const user = meQuery.data ?? null;
  const can = useCallback((permission: string) => !!user?.permissions.includes(permission), [user]);

  const value = useMemo<AuthContextValue>(
    () => ({ user, loading: meQuery.isLoading, login, logout, refresh, can }),
    [user, meQuery.isLoading, login, logout, refresh, can],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth doit être utilisé dans AuthProvider');
  return ctx;
}
