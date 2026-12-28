import { useLanguage } from "../i18n/language.tsx";
import { formatAmount } from "@peep/shared";
import type { Vault } from "@peep/stellar";
import { useEffect, useState } from "react";
import { BOT_HANDLE } from "../bot.ts";
import { Icon } from "../ui/Icon.tsx";
import { refusal, type BotState } from "./checks.ts";
import { readAmount } from "./forms.tsx";
import type { Services } from "./services.ts";
import { DECIMALS, ONE, show } from "./text.ts";
import type { Account } from "./useAccount.ts";

interface PostComposerProps {
  account: Account;
  vault: Vault;
  state: BotState;
  quote: Services["stellar"]["quote"];
}

/** Writes the command and says, before posting, what the vault would answer. */
export function PostComposer({ account, vault, state, quote }: PostComposerProps) {
  const { t: messages } = useLanguage();
  const t = messages.composer;

  const [text, setText] = useState("2");
  const [answer, setAnswer] = useState<{ amount: bigint; out: bigint | null; at: number } | null>(
    null,
  );
  const [copied, setCopied] = useState(false);
  const amount = readAmount(text);

  useEffect(() => {
    if (amount === null) return;
    let current = true;
    const timer = setTimeout(() => {
      quote(amount)
        .catch(() => null)
        .then((out) => {
          if (current) {
            setAnswer({ amount, out, at: Date.now() });
          }
        })
        .catch(() => undefined);
    }, 350);
    const expiry = setTimeout(() => {
      if (current) {
        current = false;
        setAnswer({ amount, out: null, at: Date.now() });
      }
    }, 30_000);
    return () => {
      clearTimeout(expiry);
      current = false;
      clearTimeout(timer);
    };
  }, [amount, quote, account.readAt]);

  const trialUntil = account.bot?.trialUntil;
  const [expired, setExpired] = useState<number | null>(null);
  useEffect(() => {
    if (!trialUntil) return;
    const timer = setTimeout(
      () => {
        setExpired(trialUntil);
      },
      Math.max(0, trialUntil * 1000 - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [trialUntil]);
  const trialClosed =
    trialUntil !== undefined && (expired === trialUntil || trialUntil <= account.readAt);
  const fresh = amount !== null && answer?.amount === amount ? answer : null;
  const impact =
    fresh?.out && account.price && amount
      ? 10000n - (fresh.out * ONE * 10000n) / (amount * account.price)
      : null;
  const reason =
    amount !== null && fresh !== null && fresh.out !== null
      ? refusal(vault, account.vaultXlm, state, amount, fresh.out, messages)
      : null;
  const post =
    amount === null
      ? null
      : `@${account.bot?.handle ?? BOT_HANDLE} swap ${formatAmount(amount, DECIMALS)} XLM to AQUA`;

  let verdict = { className: "wait", text: t.waiting };
  if (amount === null) verdict = { className: "no", text: t.badAmount };
  else if (trialUntil && amount !== 2n * ONE) verdict = { className: "no", text: t.trialAmount };
  else if (fresh?.out === null) {
    verdict = { className: "no", text: t.noPrice };
  } else if (fresh) {
    verdict = reason ? { className: "no", text: reason } : { className: "yes", text: t.accepts };
  }

  const copy = async () => {
    if (!post) return;
    await navigator.clipboard.writeText(post);
    setCopied(true);
  };

  return (
    <section className="card white" aria-labelledby="post-title">
      <h2 id="post-title">{t.title}</h2>
      <label className="field">
        <span>{t.amount}</span>
        <input
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setCopied(false);
          }}
        />
        <small>{t.quote(fresh?.out ? show(fresh.out) : "…")}</small>
        {fresh?.out && impact !== null ? (
          <small>
            {t.impact(
              new Date(fresh.at).toLocaleTimeString(),
              formatAmount(impact > 0n ? impact : 0n, 2),
            )}
          </small>
        ) : null}
      </label>
      <p key={verdict.className} className={`verdict ${verdict.className}`} role="status">
        {verdict.className !== "wait" && (
          <Icon name={verdict.className === "yes" ? "check" : "cross"} />
        )}
        {verdict.text}
      </p>
      <p className="post-preview">{post ?? t.placeholder}</p>
      <div className="actions">
        <button type="button" className="button" disabled={!post} onClick={() => void copy()}>
          {copied ? messages.dashboard.copied : t.copy}
        </button>
        {!account.bot?.live || trialClosed ? (
          <span className="pill pill-grey">{t.soon}</span>
        ) : !account.xHandle ||
          account.staleLink ||
          account.wallet.aqua === null ||
          verdict.className !== "yes" ? (
          <button type="button" className="button light outline" disabled>
            {t.linkFirst}
          </button>
        ) : (
          post && (
            <a
              className="button light"
              href={`https://x.com/intent/post?text=${encodeURIComponent(post)}`}
              onClick={(event) => {
                if (trialUntil && Date.now() >= trialUntil * 1000) event.preventDefault();
              }}
              target="_blank"
              rel="noreferrer"
            >
              {t.postOnX} <Icon name="out" />
            </a>
          )
        )}
      </div>
      <small>{t.note}</small>
    </section>
  );
}
