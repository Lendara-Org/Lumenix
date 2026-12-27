import { formatAmount } from "@peep/shared";
import type { Vault } from "@peep/stellar";
import { useEffect, useState } from "react";
import { BOT_HANDLE } from "../bot.ts";
import { Icon } from "../ui/Icon.tsx";
import { refusal, type BotState } from "./checks.ts";
import { readAmount } from "./forms.tsx";
import type { Services } from "./services.ts";
import { DECIMALS, show } from "./text.ts";
import type { Account } from "./useAccount.ts";

interface PostComposerProps {
  account: Account;
  vault: Vault;
  state: BotState;
  quote: Services["stellar"]["quote"];
}

/** Writes the command and says, before posting, what the vault would answer. */
export function PostComposer({ account, vault, state, quote }: PostComposerProps) {
  const [text, setText] = useState("2");
  const [answer, setAnswer] = useState<{ amount: bigint; out: bigint | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const amount = readAmount(text);

  useEffect(() => {
    if (amount === null) return;
    let current = true;
    const timer = setTimeout(() => {
      quote(amount)
        .catch(() => null)
        .then((out) => {
          if (current) setAnswer({ amount, out });
        })
        .catch(() => undefined);
    }, 350);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [amount, quote]);

  const fresh = amount !== null && answer?.amount === amount ? answer : null;
  const reason =
    amount !== null && fresh !== null && fresh.out !== null
      ? refusal(vault, account.vaultXlm, state, amount, fresh.out)
      : null;
  const post =
    amount === null
      ? null
      : `@${account.bot?.handle ?? BOT_HANDLE} swap ${formatAmount(amount, DECIMALS)} XLM to AQUA`;

  let verdict = { className: "wait", text: "Asking Aquarius for the price…" };
  if (amount === null) verdict = { className: "no", text: "Write an amount, such as 2 or 2.5." };
  else if (fresh?.out === null) {
    verdict = { className: "no", text: "Aquarius did not give a price. Try again." };
  } else if (fresh) {
    verdict = reason
      ? { className: "no", text: reason }
      : { className: "yes", text: "Your vault would accept this swap." };
  }

  const copy = async () => {
    if (!post) return;
    await navigator.clipboard.writeText(post);
    setCopied(true);
  };

  return (
    <section className="card white" aria-labelledby="post-title">
      <h2 id="post-title">Make your post</h2>
      <label className="field">
        <span>You swap, in XLM</span>
        <input
          inputMode="decimal"
          autoComplete="off"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setCopied(false);
          }}
        />
        <small>You get about {fresh?.out ? show(fresh.out) : "…"} AQUA at today’s price</small>
      </label>
      <p key={verdict.className} className={`verdict ${verdict.className}`} role="status">
        {verdict.className !== "wait" && (
          <Icon name={verdict.className === "yes" ? "check" : "cross"} />
        )}
        {verdict.text}
      </p>
      <p className="post-preview">{post ?? "Your post appears here"}</p>
      <div className="actions">
        <button type="button" className="button" disabled={!post} onClick={() => void copy()}>
          {copied ? "Copied" : "Copy post"}
        </button>
        <span className="pill pill-grey">Posting from X: coming soon</span>
      </div>
    </section>
  );
}
