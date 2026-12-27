import { useLanguage } from "../i18n/language.tsx";
import { useState, type CSSProperties } from "react";
import { BOT_HANDLE } from "../bot.ts";
import { Mascot, type Mood } from "../ui/Mascot.tsx";
import { practice, type PracticeResult } from "./practice.ts";

const MAX = 10;
const MOODS: Record<PracticeResult["verdict"], Mood> = {
  pass: "happy",
  blocked: "blocked",
  unclear: "awake",
};
const PILLS: Record<PracticeResult["verdict"], string> = {
  pass: "pill-mint",
  blocked: "pill-coral",
  unclear: "pill-sky",
};

export function Playground() {
  const t = useLanguage().t.practice;

  const [limit, setLimit] = useState(3);
  const [post, setPost] = useState(`@${BOT_HANDLE} swap 2 XLM to AQUA`);
  const result = practice(post, limit, t);
  const amount = Number(/\d+(\.\d+)?/.exec(post)?.[0] ?? 1);
  const position = (value: number) =>
    `${String(((Math.min(Math.max(value, 1), MAX) - 1) / (MAX - 1)) * 100)}%`;

  return (
    <div className="playground">
      <div className="playground-controls">
        <label className="field">
          <span>{t.write}</span>
          <input
            type="text"
            value={post}
            maxLength={280}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setPost(event.target.value);
            }}
          />
        </label>
        <label className="slider">
          <span>
            {t.size} <output>{amount} XLM</output>
          </span>
          <input
            type="range"
            min="1"
            max={MAX}
            step="0.5"
            value={amount}
            style={{ "--fill": position(amount) } as CSSProperties}
            onChange={(event) => {
              setPost(`@${BOT_HANDLE} swap ${event.target.value} XLM to AQUA`);
            }}
          />
          <span className="slider-mark" aria-hidden="true">
            <span style={{ left: position(limit) }}>{t.mark}</span>
          </span>
        </label>
        <label className="slider">
          <span>
            {t.limit} <output>{limit} XLM</output>
          </span>
          <input
            type="range"
            min="1"
            max={MAX}
            value={limit}
            style={{ "--fill": position(limit) } as CSSProperties}
            onChange={(event) => {
              setLimit(Number(event.target.value));
            }}
          />
        </label>
      </div>
      <div className={`playground-result ${result.verdict}`}>
        <Mascot key={result.verdict} mood={MOODS[result.verdict]} className="mascot-pop" />
        <div role="status">
          <span className={`pill ${PILLS[result.verdict]}`}>{result.title}</span>
          <p>{result.detail}</p>
        </div>
      </div>
    </div>
  );
}
