import { createContext, useContext, useEffect, type ReactNode } from "react";
import { usePersistentFlag } from "../hooks/usePersistentFlag";

const LanguageContext = createContext({
  english: false,
  setEnglish: (_value: boolean) => {},
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [english, setEnglish] = usePersistentFlag("flux.language.en", false);
  useEffect(() => { document.documentElement.lang = english ? "en" : "vi"; }, [english]);
  return <LanguageContext.Provider value={{ english, setEnglish }}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const { english, setEnglish } = useContext(LanguageContext);
  return { english, setEnglish, t: (vi: string, en: string) => english ? en : vi };
}
