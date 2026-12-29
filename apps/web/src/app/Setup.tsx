import { useLanguage } from "../i18n/language.tsx";
import type { OwnerAction } from "@peep/stellar";
import type { ReactNode } from "react";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";
import { ActionButton, AmountForm, RulesForm } from "./forms.tsx";
import type { Account, Stage } from "./useAccount.ts";

/** Read from the network, so the owner can leave and continue on any device. */
export function stepsDone(account: Account | null): number {
  if (!account?.wallet.exists) return 0;
  // A vault that already has rules went through every step but the last.
  if (account.wallet.aqua === null) return 1;
  if (!account.vault) return 2;
  if (!account.vault.policy) return 3;
  const used =
    account.vaultXlm > 0n ||
    account.vault.nextNonce > 0n ||
    account.activity.some(({ name }) => name === "deposited");
  return used ? 5 : 4;
}

interface SetupProps {
  account: Account | null;
  stage: Stage | null;
  problem: string | null;
  bar?: ReactNode;
  otherVault?: ReactNode;
  onConnect: () => void;
  onFund: () => void;
  onAction: (action: OwnerAction) => void;
}

export function Setup({ account, stage, problem, bar, otherVault, ...on }: SetupProps) {
  const { onConnect, onFund, onAction } = on;
  const t = useLanguage().t.setup;

  const done = stepsDone(account);
  return (
    <main className="app setup">
      <div className="wrap">
        <h1>{t.title}</h1>
        <p className="large">{t.intro}</p>
        {bar}
        {otherVault}
        <p className="progress-count">{t.progress(done)}</p>
        <div className="progress" aria-hidden="true">
          {t.steps.map((title, index) => (
            <span key={title} className={index < done ? "full" : ""} />
          ))}
        </div>
        <ol className="setup-steps">
          {t.steps.map((title, index) => {
            const state = index < done ? "done" : index === done ? "current" : "later";
            return (
              <li
                // A new key replays the entrance when a step becomes the current one.
                key={`${title} ${state}`}
                className={`setup-step ${state}`}
                aria-current={state === "current" ? "step" : undefined}
              >
                {state === "current" && <Mascot curious className={stage ? "mascot-hop" : ""} />}
                <span className="number" aria-hidden="true">
                  {index + 1}
                </span>
                <h2>{title}</h2>
                {state === "done" && (
                  <span className="pill pill-mint">
                    <Icon name="check" /> {t.done}
                  </span>
                )}
                {state === "later" && <span className="pill pill-grey">{t.next}</span>}
                {state === "current" && (
                  <div className="setup-body">
                    <StepBody
                      step={index}
                      account={account}
                      stage={stage}
                      onConnect={onConnect}
                      onFund={onFund}
                      onAction={onAction}
                    />
                    {problem && (
                      <p className="problem" role="alert">
                        {problem}
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
        <p className="note">
          <strong>{t.after}</strong>
          <br />
          {t.note}
        </p>
      </div>
    </main>
  );
}

type StepBodyProps = Omit<SetupProps, "problem"> & { step: number };

function StepBody({ step, account, stage, ...on }: StepBodyProps): ReactNode {
  const {
    t: { setup: t, forms, dashboard },
  } = useLanguage();

  if (!account) {
    return (
      <>
        <p className="large">{t.connectBody}</p>
        <div className="actions">
          <ActionButton stage={stage} onClick={on.onConnect}>
            {t.connect}
          </ActionButton>
          <a
            className="button outline"
            href="https://varialwallet.com"
            target="_blank"
            rel="noreferrer"
          >
            {t.install} <Icon name="out" />
          </a>
        </div>
      </>
    );
  }
  switch (step) {
    case 0:
      return (
        <>
          <p className="large">{t.fundBody}</p>
          <ActionButton stage={stage} onClick={on.onFund}>
            {t.fund}
          </ActionButton>
        </>
      );
    case 1:
      return (
        <>
          <p className="large">{t.allowBody}</p>
          <ActionButton
            stage={stage}
            onClick={() => {
              on.onAction({ kind: "allowAqua" });
            }}
          >
            {" "}
            {t.allow}{" "}
          </ActionButton>
        </>
      );
    case 2:
      return (
        <>
          <p className="large">{t.vaultBody}</p>
          <ActionButton
            stage={stage}
            onClick={() => {
              on.onAction({ kind: "createVault" });
            }}
          >
            {t.vault}
          </ActionButton>
        </>
      );
    case 3:
      return (
        <>
          <p className="large">{t.rulesBody}</p>
          <RulesForm
            operator={account.bot?.operator ?? null}
            price={account.price}
            stage={stage}
            onSubmit={(rules) => {
              on.onAction({ kind: "setRules", vault: account.vaultId, rules });
            }}
          />
        </>
      );
    default:
      return (
        <>
          <p className="large">{t.depositBody}</p>
          {account.vault?.policy?.enabled && (
            <ActionButton
              stage={stage}
              className="danger"
              onClick={() => {
                on.onAction({ kind: "revoke", vault: account.vaultId });
              }}
            >
              {dashboard.turnOff}
            </ActionButton>
          )}
          <AmountForm
            verb={forms.deposit}
            max={account.wallet.spendable}
            maxLabel={forms.inWallet}
            initial="10"
            stage={stage}
            onSubmit={(amount) => {
              on.onAction({ kind: "deposit", vault: account.vaultId, amount });
            }}
          />
        </>
      );
  }
}
