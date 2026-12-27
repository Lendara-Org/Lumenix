import type { OwnerAction } from "@peep/stellar";
import type { ReactNode } from "react";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";
import { ActionButton, AmountForm, RulesForm } from "./forms.tsx";
import type { Account, Stage } from "./useAccount.ts";

const TITLES = [
  "Connect your wallet",
  "Allow AQUA in your wallet",
  "Create your vault",
  "Set your rules",
  "Deposit XLM",
] as const;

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
  onConnect: () => void;
  onFund: () => void;
  onAction: (action: OwnerAction) => void;
}

export function Setup({ account, stage, problem, onConnect, onFund, onAction }: SetupProps) {
  const done = stepsDone(account);
  return (
    <main className="app setup">
      <div className="wrap">
        <h1>Get started</h1>
        <p className="large">
          {done === 0 ? "Five short steps, with free test tokens." : `${String(done)} of 5 done`}
        </p>
        <div className="progress" aria-hidden="true">
          {TITLES.map((title, index) => (
            <span key={title} className={index < done ? "full" : ""} />
          ))}
        </div>
        <ol className="setup-steps">
          {TITLES.map((title, index) => {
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
                    <Icon name="check" /> Done
                  </span>
                )}
                {state === "later" && <span className="pill pill-grey">Next</span>}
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
          Test network: no real money, not audited. You sign every step in your own wallet, and Peep
          never sees your secret key.
        </p>
      </div>
    </main>
  );
}

type StepBodyProps = Omit<SetupProps, "problem"> & { step: number };

function StepBody({ step, account, stage, ...on }: StepBodyProps): ReactNode {
  if (!account) {
    return (
      <>
        <p className="large">
          Peep works with Varial, the Stellar wallet that used to be called Freighter. Set it to
          Testnet first.
        </p>
        <div className="actions">
          <ActionButton stage={stage} onClick={on.onConnect}>
            Connect Varial
          </ActionButton>
          <a
            className="button outline"
            href="https://varialwallet.com"
            target="_blank"
            rel="noreferrer"
          >
            Get Varial <Icon name="out" />
          </a>
        </div>
      </>
    );
  }
  switch (step) {
    case 0:
      return (
        <>
          <p className="large">Your wallet is connected but empty. Test XLM is free.</p>
          <ActionButton stage={stage} onClick={on.onFund}>
            Get free test XLM
          </ActionButton>
        </>
      );
    case 1:
      return (
        <>
          <p className="large">So you can receive the tokens you swap.</p>
          <ActionButton
            stage={stage}
            onClick={() => {
              on.onAction({ kind: "allowAqua" });
            }}
          >
            Allow AQUA
          </ActionButton>
        </>
      );
    case 2:
      return (
        <>
          <p className="large">
            A contract on Stellar that belongs to you. It holds your XLM and checks every swap.
          </p>
          <ActionButton
            stage={stage}
            onClick={() => {
              on.onAction({ kind: "createVault" });
            }}
          >
            Create my vault
          </ActionButton>
        </>
      );
    case 3:
      return (
        <>
          <p className="large">Peep can never go past them, and you can change them any time.</p>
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
          <p className="large">Your XLM goes to your own vault. Withdraw it any time.</p>
          <AmountForm
            verb="Deposit"
            max={account.wallet.spendable}
            maxLabel="In your wallet"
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
