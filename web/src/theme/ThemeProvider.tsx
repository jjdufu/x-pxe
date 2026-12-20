// 主题上下文：明暗模式偏好、系统跟随、三态循环切换与 <html> 同步。
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { applyTheme, effectiveMode, loadModeChoice, saveModeChoice, type Mode, type ModeChoice } from "./state";

export type { Mode, ModeChoice } from "./state";

export interface ThemeContextValue {
  choice: ModeChoice;
  mode: Mode;
  setChoice: (next: ModeChoice) => void;
  cycleMode: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const DARK_QUERY = "(prefers-color-scheme: dark)";

const NEXT_MODE: Record<ModeChoice, ModeChoice> = {
  system: "light",
  light: "dark",
  dark: "system",
};

function systemPrefersDark(): boolean {
  return typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [choice, setChoiceState] = useState<ModeChoice>(loadModeChoice);
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  const mode = effectiveMode(choice, systemDark);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const media = window.matchMedia(DARK_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };
    media.addEventListener("change", onChange);
    return () => {
      media.removeEventListener("change", onChange);
    };
  }, []);

  useLayoutEffect(() => {
    applyTheme(mode);
  }, [mode]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      choice,
      mode,
      setChoice: (next) => {
        setChoiceState(next);
        saveModeChoice(next);
      },
      cycleMode: () => {
        const next = NEXT_MODE[choice];
        setChoiceState(next);
        saveModeChoice(next);
      },
    }),
    [choice, mode],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (value === null) throw new Error("useTheme 必须在 ThemeProvider 内使用");
  return value;
}
