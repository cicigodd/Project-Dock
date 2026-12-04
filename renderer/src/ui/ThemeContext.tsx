import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  setMode: (m: ThemeMode) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = "vela_theme";

function readInitialMode(): ThemeMode {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    // ignore storage failures
  }
  return "system";
}

function getSystemDark(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: "light",
  resolvedTheme: "light",
  isDark: false,
  setMode: () => {},
  toggleTheme: () => {},
});

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [mode, setModeState] = useState<ThemeMode>(readInitialMode);
  const [sysDark, setSysDark] = useState<boolean>(getSystemDark);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSysDark(e.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const resolvedTheme: ResolvedTheme =
    mode === "system" ? (sysDark ? "dark" : "light") : mode;

  const applyDomTheme = useCallback((nextResolved: ResolvedTheme) => {
    document.documentElement.dataset.theme = nextResolved;
    document.documentElement.style.colorScheme = nextResolved;
  }, []);

  useEffect(() => {
    applyDomTheme(resolvedTheme);
  }, [resolvedTheme, applyDomTheme]);

  const setMode = useCallback(
    (m: ThemeMode) => {
      setModeState(m);
      const nextResolved: ResolvedTheme =
        m === "system" ? (getSystemDark() ? "dark" : "light") : m;
      applyDomTheme(nextResolved);
      try {
        localStorage.setItem(STORAGE_KEY, m);
      } catch {
        // ignore storage failures
      }
    },
    [applyDomTheme]
  );

  const toggleTheme = useCallback(() => {
    setModeState((prev) => {
      const prevResolved: ResolvedTheme =
        prev === "system" ? (getSystemDark() ? "dark" : "light") : prev;
      const next: ThemeMode = prevResolved === "dark" ? "light" : "dark";
      applyDomTheme(next);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore storage failures
      }
      return next;
    });
  }, [applyDomTheme]);

  const value = useMemo(
    () => ({
      mode,
      resolvedTheme,
      isDark: resolvedTheme === "dark",
      setMode,
      toggleTheme,
    }),
    [mode, resolvedTheme, setMode, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export const useTheme = () => useContext(ThemeContext);
