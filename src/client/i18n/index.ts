import { createContext, useContext } from "react";
import { ar } from "./ar";
import { en, type Dictionary } from "./en";

export type Language = "en" | "ar";
export const dictionaries: Record<Language, Dictionary> = { en, ar };

/** The player's own choice if there is one, otherwise the browser's language. */
export function firstLanguage(): Language {
  const chosen = localStorage.getItem("language");
  if (chosen === "en" || chosen === "ar") return chosen;
  return navigator.language.toLowerCase().startsWith("ar") ? "ar" : "en";
}

export type { Dictionary };

export const TextContext = createContext<Dictionary>(en);

/** All visible text for the current language. */
export function useText(): Dictionary {
  return useContext(TextContext);
}
