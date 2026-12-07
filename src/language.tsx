import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

type Language = "en" | "te";
type LanguageContextValue = { language: Language; setLanguage: (language: Language) => void; tr: (english: string, telugu: string) => string };
const LanguageContext = createContext<LanguageContextValue>({ language: "en", setLanguage: () => {}, tr: (english) => english });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>(() => {
    try { return localStorage.getItem("rescue-language") === "te" ? "te" : "en"; } catch { return "en"; }
  });
  useEffect(() => {
    document.documentElement.lang = language;
    try { localStorage.setItem("rescue-language", language); } catch { /* Storage is optional. */ }
  }, [language]);
  return <LanguageContext.Provider value={{ language, setLanguage, tr: (english, telugu) => language === "te" ? telugu : english }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() { return useContext(LanguageContext); }

export function LanguageSelector() {
  const { language, setLanguage } = useLanguage();
  return <label className="language-selector"><span className="sr-only">Language / భాష</span><select value={language} onChange={(event) => setLanguage(event.target.value as Language)} aria-label="Language / భాష"><option value="en">English</option><option value="te">తెలుగు</option></select></label>;
}
