import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { en, type Messages } from "./en.ts";
import { es } from "./es.ts";

export type Language = "en" | "es";

const MESSAGES: Record<Language, Messages> = { en, es };
const STORAGE_KEY = "peep-language";

interface LanguageValue {
  language: Language;
  t: Messages;
  toggle: () => void;
}

const LanguageContext = createContext<LanguageValue>({
  language: "en",
  t: en,
  toggle: () => undefined,
});

/** The visitor's last choice, or else the browser's language. */
function initialLanguage(): Language {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage can be blocked; the browser's language still works.
  }
  if (saved === "en" || saved === "es") return saved;
  return navigator.language.toLowerCase().startsWith("es") ? "es" : "en";
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(initialLanguage);
  const t = MESSAGES[language];

  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t.title;
  }, [language, t]);

  const toggle = () => {
    const next = language === "en" ? "es" : "en";
    setLanguage(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // The choice lasts until the page is reloaded.
    }
  };
  return <LanguageContext value={{ language, t, toggle }}>{children}</LanguageContext>;
}

export function useLanguage(): LanguageValue {
  return useContext(LanguageContext);
}

export function LanguageButton() {
  const { language, t, toggle } = useLanguage();
  const other = language === "en" ? "es" : "en";
  return (
    <button
      type="button"
      className="language"
      lang={other}
      aria-label={t.otherLanguage}
      title={t.otherLanguage}
      onClick={toggle}
    >
      {other.toUpperCase()}
    </button>
  );
}
