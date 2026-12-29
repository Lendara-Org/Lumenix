import { useLanguage } from "../i18n/language.tsx";
import { useState, type CSSProperties } from "react";
import { BOT_HANDLE } from "../bot.ts";
import { practice, type PracticeResult } from "./practice.ts";

const MAX = 10;
const PILLS: Record<PracticeResult["verdict"], string> = {
  pass: "pill-mint",
  blocked: "pill-coral",
  unclear: "pill-sky",
};

/** Payments in practice go to this name. Nobody is looked up. */
const SAMPLE_PAYEE = "friend";
const write = (amount: number | string, payee?: string, asset = "XLM") =>
  `@${BOT_HANDLE} ${payee ? "send" : "swap"} ${String(amount)} ${asset} to ${payee ? `@${payee}` : "AQUA"}`;

export function Playground() {
  const { practice: t, composer } = useLanguage().t;

  const [limit, setLimit] = useState(3);
  const [post, setPost] = useState(write(2));
  const result = practice(post, limit, t);
  const amount = Number(/\d+(\.\d+)?/.exec(post)?.[0] ?? 1);
  // Whoever the visitor wrote stays while they try other amounts.
  const paying = /^\s*@\w+\s+send\b/i.test(post);
  const payee = /\bto\s+@?(\w{1,15})\s*$/i.exec(post)?.[1] ?? SAMPLE_PAYEE;
  const asset = paying && /\bUSDC\b/i.test(post) ? "USDC" : "XLM";
  const position = (value: number) =>
    `${String(((Math.min(Math.max(value, 1), MAX) - 1) / (MAX - 1)) * 100)}%`;

  return (
    <div className="playground">
      <div className="playground-controls">
        <fieldset className="choices">
          <legend className="visually-hidden">{composer.kind}</legend>
          {[false, true].map((option) => (
            <label key={String(option)}>
              <input
                type="radio"
                name="practice-kind"
                checked={paying === option}
                onChange={() => {
                  setPost(write(amount, option ? SAMPLE_PAYEE : undefined));
                }}
              />
              {option ? composer.pay : composer.swap}
            </label>
          ))}
        </fieldset>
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
            {t.size}{" "}
            <output>
              {amount} {asset}
            </output>
          </span>
          <input
            type="range"
            min="1"
            max={MAX}
            step="0.5"
            value={amount}
            style={{ "--fill": position(amount) } as CSSProperties}
            onChange={(event) => {
              setPost(write(event.target.value, paying ? payee : undefined, asset));
            }}
          />
          <span className="slider-mark" aria-hidden="true">
            <span style={{ left: position(limit) }}>{t.mark}</span>
          </span>
        </label>
        <label className="slider">
          <span>
            {t.limit}{" "}
            <output>
              {limit} {asset}
            </output>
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
        <div className="playground-status" role="status">
          <p>{result.detail}</p>
          <span key={result.verdict} className={`pill pill-pop ${PILLS[result.verdict]}`}>
            {result.title}
          </span>
        </div>
      </div>
    </div>
  );
}
