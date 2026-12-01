import { useCallback, useEffect, useRef, useState } from "react";
import type { AppSettings, ThemePreference } from "../types";
import { getAppSettings, updateAppSettings } from "../services/tauri";
import { isBenignTauriInvokeFailure } from "../services/tauri/shared";
import { useDocumentTheme } from "./useDocumentTheme";
import { normalizeThemePreference } from "../utils/cycleThemePreference";

const THEME_STORAGE_KEY = "caret.theme.fallback";
const THEME_STORAGE_KEY_LEGACY = "cursor-monitor.theme.fallback";

function readFallbackTheme(): ThemePreference {
  try {
    const raw =
      localStorage.getItem(THEME_STORAGE_KEY) ??
      localStorage.getItem(THEME_STORAGE_KEY_LEGACY);
    if (
      raw !== null &&
      localStorage.getItem(THEME_STORAGE_KEY) === null &&
      localStorage.getItem(THEME_STORAGE_KEY_LEGACY) !== null
    ) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, raw);
      } catch {
        /* ignore */
      }
    }
    if (raw === null) {
      return "system";
    }
    return normalizeThemePreference(raw);
  } catch {
    /* ignore */
  }
  return "system";
}

function writeFallbackTheme(theme: ThemePreference): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* ignore */
  }
}

function withNormalizedTheme(settings: AppSettings): AppSettings {
  const theme = normalizeThemePreference(settings.theme);
  if (theme === settings.theme) {
    return settings;
  }
  return { ...settings, theme };
}

/** Legacy dictation fields removed from `AppSettings` — strip if present in merged JSON. */
function withoutLegacyAppSettingsKeys(
  settings: AppSettings,
): { settings: AppSettings; hadLegacy: boolean } {
  type Ext = AppSettings & {
    dictationEnabled?: boolean;
    dictationHoldKey?: string | null;
  };
  const s = settings as Ext;
  if (
    !Object.prototype.hasOwnProperty.call(s, "dictationEnabled") &&
    !Object.prototype.hasOwnProperty.call(s, "dictationHoldKey")
  ) {
    return { settings, hadLegacy: false };
  }
  const { dictationEnabled: _a, dictationHoldKey: _b, ...rest } = s;
  return { settings: rest as AppSettings, hadLegacy: true };
}

type UseAppSettingsThemeResult = {
  appSettings: AppSettings | null;
  themePreference: ThemePreference;
  setThemePreference: (theme: ThemePreference) => void;
  applyAppSettingsPatch: (patch: Partial<AppSettings>) => Promise<AppSettings | null>;
  settingsReady: boolean;
};

/**
 * Loads app settings (for theme persistence), syncs `data-theme`, and exposes theme updates.
 * When Tauri settings are unavailable, falls back to localStorage for preference only.
 */
export function useAppSettingsTheme(): UseAppSettingsThemeResult {
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [fallbackTheme, setFallbackTheme] = useState<ThemePreference>(readFallbackTheme);
  const [loaded, setLoaded] = useState(false);
  const userChangedThemeBeforeSettingsLoadRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void getAppSettings()
      .then((s) => {
        if (cancelled) {
          return;
        }
        const withTheme = withNormalizedTheme(s);
        const noLegacy = withoutLegacyAppSettingsKeys(withTheme);
        const next = noLegacy.settings;
        if (noLegacy.hadLegacy || next.theme !== s.theme) {
          void updateAppSettings(next).catch((err) => {
            if (!isBenignTauriInvokeFailure(err)) {
              console.error("updateAppSettings (on load) failed", err);
            }
          });
        }
        if (userChangedThemeBeforeSettingsLoadRef.current) {
          userChangedThemeBeforeSettingsLoadRef.current = false;
          const localTheme = readFallbackTheme();
          const merged: AppSettings = { ...next, theme: localTheme };
          setAppSettings(merged);
          void updateAppSettings(merged)
            .then((saved) => {
              if (!cancelled) {
                const tw = withNormalizedTheme(saved);
                setAppSettings(withoutLegacyAppSettingsKeys(tw).settings);
              }
            })
            .catch((err) => {
              if (!isBenignTauriInvokeFailure(err)) {
                console.error("updateAppSettings failed", err);
              }
              if (!cancelled) {
                setAppSettings(merged);
              }
            });
        } else {
          writeFallbackTheme(next.theme);
          setFallbackTheme(next.theme);
          setAppSettings(next);
        }
      })
      .catch((err) => {
        if (!isBenignTauriInvokeFailure(err)) {
          console.error("getAppSettings failed", err);
        }
        if (!cancelled) {
          setAppSettings(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoaded(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const themePreference = appSettings?.theme ?? fallbackTheme;
  useDocumentTheme(themePreference);

  const setThemePreference = useCallback(
    async (theme: ThemePreference) => {
      writeFallbackTheme(theme);
      setFallbackTheme(theme);

      if (!appSettings) {
        userChangedThemeBeforeSettingsLoadRef.current = true;
        return;
      }
      const next: AppSettings = { ...appSettings, theme };
      try {
        const saved = await updateAppSettings(next);
        setAppSettings(withNormalizedTheme(saved));
      } catch (err) {
        if (!isBenignTauriInvokeFailure(err)) {
          console.error("updateAppSettings failed", err);
        }
        writeFallbackTheme(appSettings.theme);
        setFallbackTheme(appSettings.theme);
      }
    },
    [appSettings],
  );

  const applyAppSettingsPatch = useCallback(
    async (patch: Partial<AppSettings>) => {
      if (!appSettings) {
        return null;
      }
      const next: AppSettings = { ...appSettings, ...patch };
      try {
        const saved = await updateAppSettings(next);
        const normalized = withNormalizedTheme(saved);
        setAppSettings(normalized);
        return normalized;
      } catch (err) {
        if (!isBenignTauriInvokeFailure(err)) {
          console.error("updateAppSettings failed", err);
        }
        return null;
      }
    },
    [appSettings],
  );

  return {
    appSettings,
    themePreference,
    setThemePreference,
    applyAppSettingsPatch,
    settingsReady: loaded,
  };
}
