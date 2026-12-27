import { TESTNET, type ActivityEvent, type OwnerAction, type Vault } from "@peep/stellar";
import { useState } from "react";
import { Icon } from "../ui/Icon.tsx";
import { Mascot, type Mood } from "../ui/Mascot.tsx";
import { BOT_STATES, botState, type BotState } from "./checks.ts";
import { Dialog } from "./Dialog.tsx";
import { ActionButton, AmountForm, RulesForm } from "./forms.tsx";
import { PostComposer } from "./PostComposer.tsx";
import type { Services } from "./services.ts";
import { shortAddress, show, timeLeft, transactionUrl } from "./text.ts";
import type { Account, Stage } from "./useAccount.ts";

type Panel = "deposit" | "withdraw" | "rules" | "revoke";

const TITLES: Record<Panel, string> = {
  deposit: "Deposit XLM",
  withdraw: "Withdraw XLM",
  rules: "Your rules",
  revoke: "Turn off Peep?",
};

interface OverviewProps {
  account: Account;
  vault: Vault;
  stage: Stage | null;
  problem: string | null;
  quote: Services["stellar"]["quote"];
  /** Resolves to true when the network confirmed it. */
  onAction: (action: OwnerAction) => Promise<boolean>;
  onClearProblem: () => void;
}

export function Overview(props: OverviewProps) {
  const { account, vault, stage, problem, onAction } = props;
  const [panel, setPanel] = useState<Panel | null>(null);
  const { policy } = vault;
  const state = botState(vault, account.vaultXlm, account.bot?.operator ?? null, account.readAt);
  // The vault keeps what is left; the total is in the event of the last rules.
  const lastRules = account.activity.find((event) => event.name === "policy_set");
  const budget = lastRules?.name === "policy_set" ? lastRules.budget : null;

  const open = (next: Panel | null) => {
    props.onClearProblem();
    setPanel(next);
  };
  const act = async (action: OwnerAction) => {
    if (await onAction(action)) setPanel(null);
  };

  return (
    <main className="app">
      <div className="wrap">
        <div className="page-head">
          <div>
            <h1>Dashboard</h1>
            <p className="large">Your vault, your rules and what Peep did.</p>
          </div>
          <BotStatus state={state} />
        </div>

        {problem && !panel && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}

        <div className="cards">
          <div>
            <section className="card lilac" aria-labelledby="vault-title">
              <h2 id="vault-title">Your vault</h2>
              <p className="balance">{show(account.vaultXlm)} XLM</p>
              <div className="actions">
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    open("deposit");
                  }}
                >
                  Deposit
                </button>
                <button
                  type="button"
                  className="button light"
                  disabled={account.vaultXlm === 0n}
                  onClick={() => {
                    open("withdraw");
                  }}
                >
                  Withdraw
                </button>
              </div>
              <p>
                In your wallet: {show(account.wallet.spendable)} XLM and{" "}
                {show(account.wallet.aqua ?? 0n)} AQUA
              </p>
              <CopyVault id={account.vaultId} />
            </section>

            <section className="card sky" aria-labelledby="rules-title">
              <h2 id="rules-title">{policy?.enabled ? "Your rules" : "Your last rules"}</h2>
              {policy && (
                <dl className="rows">
                  <div>
                    <dt>Max per swap</dt>
                    <dd>{show(policy.maxPerTrade)} XLM</dd>
                  </div>
                  <div>
                    <dt>Budget left</dt>
                    <dd>
                      {show(policy.remainingBudget)}
                      {budget !== null && ` of ${show(budget)}`} XLM
                    </dd>
                    {budget !== null && budget > 0n && (
                      <div className="meter" aria-hidden="true">
                        <span
                          style={{
                            width: `${String((policy.remainingBudget * 100n) / budget)}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                  <div>
                    <dt>Lowest price for 1 XLM</dt>
                    <dd>{show((policy.minRateNum * 10n ** 7n) / policy.minRateDen)} AQUA</dd>
                  </div>
                  <div>
                    <dt>Rules end in</dt>
                    <dd>
                      {state === "expired"
                        ? "Ended"
                        : timeLeft(Number(policy.validUntil), account.readAt)}
                    </dd>
                  </div>
                </dl>
              )}
              <div className="actions">
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    open("rules");
                  }}
                >
                  {policy?.enabled ? "Change rules" : "Turn on Peep"}
                </button>
                {policy?.enabled && (
                  <button
                    type="button"
                    className="button danger"
                    onClick={() => {
                      open("revoke");
                    }}
                  >
                    Turn off Peep
                  </button>
                )}
              </div>
            </section>
          </div>

          <div>
            <PostComposer account={account} vault={vault} state={state} quote={props.quote} />
            <Activity events={account.activity} />
          </div>
        </div>
      </div>

      {panel && (
        <Dialog
          title={TITLES[panel]}
          onClose={() => {
            open(null);
          }}
        >
          <div className="form">
            {panel === "deposit" && (
              <AmountForm
                verb="Deposit"
                max={account.wallet.spendable}
                maxLabel="In your wallet"
                stage={stage}
                onSubmit={(amount) => void act({ kind: "deposit", vault: account.vaultId, amount })}
              />
            )}
            {panel === "withdraw" && (
              <AmountForm
                verb="Withdraw"
                max={account.vaultXlm}
                maxLabel="In your vault"
                stage={stage}
                onSubmit={(amount) =>
                  void act({
                    kind: "withdraw",
                    vault: account.vaultId,
                    token: TESTNET.assets.XLM.contract,
                    amount,
                  })
                }
              />
            )}
            {panel === "rules" && (
              <>
                <p>New rules replace the old ones and start the budget again.</p>
                <RulesForm
                  operator={account.bot?.operator ?? null}
                  price={account.price}
                  {...(policy && {
                    current: {
                      maxPerTrade: policy.maxPerTrade,
                      budget: budget ?? policy.maxPerTrade,
                    },
                  })}
                  stage={stage}
                  onSubmit={(rules) =>
                    void act({ kind: "setRules", vault: account.vaultId, rules })
                  }
                />
              </>
            )}
            {panel === "revoke" && (
              <>
                <p>
                  All swaps stop at once, even one already on its way. Your money stays in your
                  vault.
                </p>
                <div className="actions">
                  <ActionButton
                    stage={stage}
                    className="danger"
                    onClick={() => void act({ kind: "revoke", vault: account.vaultId })}
                  >
                    Turn off Peep
                  </ActionButton>
                </div>
              </>
            )}
            {problem && (
              <p className="problem" role="alert">
                {problem}
              </p>
            )}
          </div>
        </Dialog>
      )}
    </main>
  );
}

function CopyVault({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(id);
    setCopied(true);
  };
  return (
    <p>
      Address: {shortAddress(id)}{" "}
      <button type="button" className="link-button" onClick={() => void copy()}>
        {copied ? "Copied" : "Copy address"}
      </button>
    </p>
  );
}

function BotStatus({ state }: { state: BotState }) {
  const mood: Mood = state === "on" ? "awake" : state === "off" ? "asleep" : "blocked";
  const { label, detail } = BOT_STATES[state];
  return (
    <div className="sheet bot-status" role="status">
      <Mascot mood={mood} curious />
      <div>
        <span className={`pill ${state === "on" ? "pill-mint" : "pill-coral"}`}>Peep: {label}</span>
        <p>{detail}</p>
      </div>
    </div>
  );
}

function describe(event: ActivityEvent): { text: string; label: string; pill: string } {
  switch (event.name) {
    case "swapped":
      return {
        text: `Swapped ${show(event.amount_in)} XLM for ${show(event.amount_out)} AQUA`,
        label: "Swapped",
        pill: "pill-gold",
      };
    case "deposited":
      return { text: `Deposited ${show(event.amount)} XLM`, label: "Deposit", pill: "pill-sky" };
    case "withdrawn": {
      const token = event.token === TESTNET.assets.XLM.contract ? "XLM" : "AQUA";
      return {
        text: `Withdrew ${show(event.amount)} ${token}`,
        label: "Withdrawal",
        pill: "pill-sky",
      };
    }
    case "policy_set":
      return {
        text: `New rules: up to ${show(event.max_per_trade)} XLM per swap`,
        label: "Rules",
        pill: "pill-mint",
      };
    case "revoked":
      return { text: "You turned off Peep", label: "Off", pill: "pill-coral" };
  }
}

const TIME = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function Activity({ events }: { events: ActivityEvent[] }) {
  return (
    <section className="card white" aria-labelledby="activity-title">
      <h2 id="activity-title">Activity</h2>
      {events.length === 0 ? (
        <p>Nothing in the last seven days.</p>
      ) : (
        <ul className="activity">
          {events.slice(0, 8).map((event) => {
            const { text, label, pill } = describe(event);
            return (
              <li key={event.id}>
                <div>
                  <strong>{text}</strong>
                  <br />
                  <a href={transactionUrl(event.txHash)} target="_blank" rel="noreferrer">
                    {TIME.format(new Date(event.at))}&nbsp;
                    <Icon name="out" />
                    <span className="visually-hidden"> See the transaction</span>
                  </a>
                </div>
                <span className={`pill ${pill}`}>{label}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
