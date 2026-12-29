import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, getToken, setToken } from "@/lib/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [info, setInfo] = useState(null);
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshInfo = useCallback(async () => {
    try {
      const next = await api.publicInfo();
      setInfo(next);
      return next;
    } catch {
      setInfo((prev) => prev || null);
      return null;
    }
  }, []);

  const load = useCallback(async () => {
    const next = await refreshInfo();
    try {
      if (getToken() || next?.guestEnabled) {
        const me = await api.auth.me();
        setUser(me.user);
      } else {
        setUser(null);
      }
    } catch {
      setToken("");
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [refreshInfo]);

  useEffect(() => {
    load();
  }, [load]);

  const signIn = useCallback((token, nextUser) => {
    setToken(token);
    setUser(nextUser);
  }, []);

  const signOut = useCallback(() => {
    setToken("");
    setUser(null);
  }, []);

  const value = useMemo(
    () => ({
      info,
      user,
      loading,
      isAdmin: user?.role === "admin",
      isGuest: user?.role === "guest",
      refreshInfo,
      reload: load,
      signIn,
      signOut,
    }),
    [info, user, loading, refreshInfo, load, signIn, signOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
