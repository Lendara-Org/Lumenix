import { supportsPayments, type Vault } from "@peep/stellar";
import type { ReactNode } from "react";
import { useLanguage } from "../i18n/language.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";
import type { BotState } from "./checks.ts";
import { ActionButton } from "./forms.tsx";
import type { Account, Stage } from "./useAccount.ts";

interface NextStepProps {
  account: Account;
  vault: Vault;
  state: BotState;
  stage: Stage | null;
  onAllow: () => void;
  onDeposit: () => void;
  onRules: () => void;
  onApprove: () => void;
  onLinkX: () => void;
}

/** What is missing before a post works, in the order of the cards. It goes away when all is done. */
export function NextStep({ account, vault, state, stage, ...on }: NextStepProps) {
  const { t: messages } = useLanguage();
  const t = messages.nextStep;
  const { asset, wallet, bot } = account;
  const inUsdc = asset === "USDC";
  const accepts = (inUsdc ? wallet.usdc : wallet.aqua) !== null;

  const button = (label: string, onClick: () => void): ReactNode => (
    <ActionButton stage={stage} onClick={onClick}>
      {label}
    </ActionButton>
  );
  const steps = [
    {
      title: t.deposit(asset),
      done: account.balance > 0n,
      body: accepts ? t.depositBody : t.allowBody(inUsdc ? "USDC" : "AQUA"),
      action: !accepts ? (
        button(t.allow(inUsdc ? "USDC" : "AQUA"), on.onAllow)
      ) : inUsdc && wallet.usdc === 0n ? (
        <a className="button" href="https://faucet.circle.com" target="_blank" rel="noreferrer">
          {messages.usdc.faucet} <Icon name="out" />
        </a>
      ) : (
        button(t.depositNow, on.onDeposit)
      ),
    },
    {
      title: t.rules,
      done: state === "on" || state === "empty",
      body: t.rulesBody,
      action: button(t.rulesNow, on.onRules),
    },
    // Swaps need nobody else, so only the vault that just pays asks for this.
    ...(inUsdc && supportsPayments(vault)
      ? [
          {
            title: t.approve,
            done: Object.keys(vault.payees).length > 0,
            body: t.approveBody,
            action: button(t.approveNow, on.onApprove),
          },
        ]
      : []),
    ...(bot?.canLinkX
      ? [
          {
            title: t.link,
            done: !!account.xHandle && !account.staleLink,
            body: t.linkBody,
            action: button(t.linkNow, on.onLinkX),
          },
        ]
      : []),
  ];
  const next = steps.find(({ done }) => !done);
  if (!next) return null;
  return (
    <section className="next-step" aria-labelledby="next-title">
      <ol>
        {steps.map((step, index) => (
          <li
            key={step.title}
            className={step.done ? "done" : step === next ? "current" : ""}
            aria-current={step === next ? "step" : undefined}
          >
            <span className="number" aria-hidden="true">
              {step.done ? <Icon name="check" /> : index + 1}
            </span>
            {step.title}
            {step.done && <span className="visually-hidden"> {messages.setup.done}</span>}
          </li>
        ))}
      </ol>
      <div className="next-body">
        <Mascot curious className={stage ? "mascot-hop" : ""} />
        <div>
          <h2 id="next-title">{t.title(next.title)}</h2>
          <p>{next.body}</p>
        </div>
        {next.action}
      </div>
    </section>
  );
}
