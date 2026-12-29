import type { Language } from "../i18n/language.tsx";

export const PEEP_IDS = ["spark", "chill", "guard", "scout", "buddy"] as const;

export type PeepId = (typeof PEEP_IDS)[number];

interface PeepLook {
  name: string;
  /** Top to bottom colors of the card. */
  sky: readonly [string, string, string];
  partner: PeepId;
}

export const PEEPS: Record<PeepId, PeepLook> = {
  spark: { name: "Spark", sky: ["#fff6cf", "#ffd9a8", "#ffc2da"], partner: "guard" },
  chill: { name: "Chill", sky: ["#e8fbff", "#c3e4ff", "#d9d2fa"], partner: "spark" },
  guard: { name: "Guard", sky: ["#f4ffd9", "#cff5df", "#c4eeea"], partner: "buddy" },
  scout: { name: "Scout", sky: ["#f6edff", "#dcd4ff", "#cdeff5"], partner: "chill" },
  buddy: { name: "Buddy", sky: ["#fff0dc", "#ffd3e8", "#ebd6fa"], partner: "scout" },
};

export const artUrl = (id: PeepId) => `/peeps/art-${id}.svg`;
export const faceUrl = (id: PeepId) => `/peeps/face-${id}.svg`;
export const SITE = "peep-trade.vercel.app";

/** The page in `public/p` whose preview picture is in the visitor's language. */
export const sharePage = (id: PeepId, language: Language) => (language === "es" ? `${id}-es` : id);

/** The most repeated answer wins. When all differ, the first one decides. */
export function winner(answers: readonly PeepId[]): PeepId {
  const times = (id: PeepId) => answers.filter((answer) => answer === id).length;
  const repeated = answers.find((id) => times(id) > 1);
  return repeated ?? answers[0] ?? PEEP_IDS[0];
}
