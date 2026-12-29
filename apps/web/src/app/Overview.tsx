import type { Messages } from "../i18n/en.ts";
import { useLanguage } from "../i18n/language.tsx";
import {
  TESTNET,
  type ActivityEvent,
  type OwnerAction,
  type Vault,
  type VaultAsset,
} from "@peep/stellar";
import { useState, type ReactNode } from "react";
import { Icon } from "../ui/Icon.tsx";
import { Mascot, type Mood } from "../ui/Mascot.tsx";
import { botState, type BotState } from "./checks.ts";
import { Dialog } from "./Dialog.tsx";
import { ActionButton, AmountForm, RulesForm } from "./forms.tsx";
import { PayeeForm, Payees, type NewPayee, type Payee } from "./Payees.tsx";
import { PostComposer } from "./PostComposer.tsx";
import type { OrderSummary, PayeeName } from "./link.ts";
import type { Services } from "./services.ts";
import { shortAddress, show, timeLeft, transactionUrl } from "./text.ts";
import { NextStep } from "./NextStep.tsx";
import { XAccount } from "./XAccount.tsx";
import type { Account, Stage } from "./useAccount.ts";

type Panel = "deposit" | "withdraw" | "rules" | "revoke" | "payee" | "removePayee";

interface OverviewProps {
  account: Account;
  vault: Vault;
  stage: Stage | null;
  problem: string | null;
  bar?: ReactNode;
  tabs?: ReactNode;
  otherVault?: ReactNode;
  quote: Services["stellar"]["quote"];
  /** Resolves to true when the network confirmed it. */
  onAction: (action: OwnerAction) => Promise<boolean>;
  onApprovePayee: (payee: NewPayee) => Promise<boolean>;
  onReplaceVault: () => void;
  onLinkX: () => void;
  onUnlinkX: () => void;
  onClearProblem: () => void;
}

function reveal(element: HTMLElement | null) {
  element?.focus();
}

export function Overview(props: OverviewProps) {
  const { account, vault, stage, problem, onAction } = props;
  const { t: messages } = useLanguage();
  const { asset, wallet } = account;
  const inUsdc = asset === "USDC";
  const available = inUsdc ? (wallet.usdc ?? 0n) : wallet.aqua === null ? 0n : wallet.spendable;
  const { dashboard: t, forms } = messages;
  const titles: Record<Panel, string> = {
    deposit: t.depositTitle(asset),
    withdraw: t.withdrawTitle(asset),
    rules: t.rules,
    revoke: t.turnOffTitle,
    payee: messages.payees.approveTitle,
    removePayee: messages.payees.removeTitle,
  };

  const [panel, setPanel] = useState<Panel | null>(null);
  const [payee, setPayee] = useState<Payee | null>(null);
  const { policy } = vault;
  const state = botState(vault, account.balance, account.bot?.operator ?? null, account.readAt);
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
            <h1>{t.title}</h1>
            <p className="large">{t.intro}</p>
            {props.bar}
          </div>
          <BotStatus state={state} />
        </div>

        {props.tabs}
        {problem && !panel && (
          // Whoever pressed a button further down must see why nothing happened.
          <p key={problem} ref={reveal} tabIndex={-1} className="problem" role="alert">
            {problem}
          </p>
        )}
        <NextStep
          account={account}
          vault={vault}
          state={state}
          stage={stage}
          onAllow={() => void act({ kind: inUsdc ? "allowUsdc" : "allowAqua" })}
          onDeposit={() => {
            open("deposit");
          }}
          onRules={() => {
            open("rules");
          }}
          onApprove={() => {
            setPayee(null);
            open("payee");
          }}
          onLinkX={props.onLinkX}
        />

        <div className="cards">
          <div>
            <section className="card lilac" aria-labelledby="vault-title">
              <h2 id="vault-title">{inUsdc ? messages.usdc.title : t.vault}</h2>
              <p className="balance">
                {show(account.balance)} {asset}
              </p>
              <div className="actions">
                <button
                  type="button"
                  className="button"
                  disabled={available === 0n}
                  onClick={() => {
                    open("deposit");
                  }}
                >
                  {" "}
                  {forms.deposit}{" "}
                </button>
                <button
                  type="button"
                  className="button light"
                  disabled={account.balance === 0n}
                  onClick={() => {
                    open("withdraw");
                  }}
                >
                  {" "}
                  {forms.withdraw}{" "}
                </button>
              </div>
              <p>
                {inUsdc
                  ? messages.usdc.walletHolds(show(wallet.usdc ?? 0n), show(wallet.total))
                  : t.walletHolds(
                      show(wallet.total),
                      show(wallet.aqua ?? 0n),
                      show(wallet.spendable),
                    )}
              </p>
              {inUsdc && wallet.usdc === null && account.balance > 0n && (
                <ActionButton stage={stage} onClick={() => void act({ kind: "allowUsdc" })}>
                  {messages.usdc.allow}
                </ActionButton>
              )}
              {inUsdc && wallet.usdc === 0n && account.balance > 0n && (
                <p>
                  <a href="https://faucet.circle.com" target="_blank" rel="noreferrer">
                    {messages.usdc.faucet} <Icon name="out" />
                  </a>
                </p>
              )}
              {!inUsdc && wallet.aqua === null && account.balance > 0n && (
                <ActionButton stage={stage} onClick={() => void act({ kind: "allowAqua" })}>
                  {messages.setup.allow}
                </ActionButton>
              )}
              <CopyVault id={account.vaultId} />
              {props.otherVault}
            </section>

            <section className="card sky" aria-labelledby="rules-title">
              <h2 id="rules-title">{!policy || policy.enabled ? t.rules : t.lastRules}</h2>
              {policy && (
                <dl className="rows">
                  <div>
                    <dt>{t.max}</dt>
                    <dd>
                      {show(policy.maxPerTrade)} {asset}
                    </dd>
                  </div>
                  <div>
                    <dt>{t.budgetLeft}</dt>
                    <dd>
                      {budget === null
                        ? show(policy.remainingBudget)
                        : t.of(show(policy.remainingBudget), show(budget))}{" "}
                      {asset}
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
                  {!inUsdc && (
                    <div>
                      <dt>{t.lowestPrice}</dt>
                      <dd>{show((policy.minRateNum * 10n ** 7n) / policy.minRateDen)} AQUA</dd>
                    </div>
                  )}
                  <div>
                    <dt>{t.ends}</dt>
                    <dd>
                      {state === "expired"
                        ? t.ended
                        : timeLeft(Number(policy.validUntil), account.readAt, messages)}{" "}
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
                  {policy?.enabled ? t.change : t.turnOn}
                </button>
                {policy?.enabled && (
                  <button
                    type="button"
                    className="button danger"
                    onClick={() => {
                      open("revoke");
                    }}
                  >
                    {t.turnOff}
                  </button>
                )}
              </div>
            </section>

            <Payees
              account={account}
              vault={vault}
              stage={stage}
              onReplaceVault={props.onReplaceVault}
              onAdd={() => {
                setPayee(null);
                open("payee");
              }}
              onChange={(next) => {
                setPayee(next);
                open("payee");
              }}
              onRemove={(next) => {
                setPayee(next);
                open("removePayee");
              }}
            />
          </div>

          <div>
            <XAccount
              account={account}
              stage={stage}
              onLink={props.onLinkX}
              onUnlink={props.onUnlinkX}
              onRules={() => {
                open("rules");
              }}
            />
            <PostComposer account={account} vault={vault} state={state} quote={props.quote} />
            {account.activityUnavailable && <p role="status">{messages.activity.unavailable}</p>}
            <Activity account={account} />
          </div>
        </div>
      </div>

      {panel && (
        <Dialog
          title={titles[panel]}
          onClose={() => {
            open(null);
          }}
        >
          <div className="form">
            {panel === "deposit" && (
              <AmountForm
                verb={forms.deposit}
                asset={asset}
                max={available}
                maxLabel={forms.inWallet}
                stage={stage}
                onSubmit={(amount) => void act({ kind: "deposit", vault: account.vaultId, amount })}
              />
            )}
            {panel === "withdraw" && (
              <AmountForm
                verb={forms.withdraw}
                asset={asset}
                max={account.balance}
                maxLabel={forms.inVault}
                stage={stage}
                onSubmit={(amount) =>
                  void act({
                    kind: "withdraw",
                    vault: account.vaultId,
                    token: TESTNET.assets[asset].contract,
                    amount,
                  })
                }
              />
            )}
            {panel === "rules" && (
              <>
                <p>{t.replaceRules}</p>
                <RulesForm
                  key={vault.generation}
                  asset={asset}
                  operator={account.bot?.operator ?? null}
                  price={account.price}
                  {...(policy && {
                    current: {
                      maxPerTrade: policy.maxPerTrade,
                      budget: policy.remainingBudget,
                      rate:
                        policy.minRateNum % policy.minRateDen === 0n
                          ? String(policy.minRateNum / policy.minRateDen)
                          : "",
                      expires: Number(policy.validUntil),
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
                <p>{t.turnOffBody}</p>
                <div className="actions">
                  <ActionButton
                    stage={stage}
                    className="danger"
                    onClick={() => void act({ kind: "revoke", vault: account.vaultId })}
                  >
                    {t.turnOff}
                  </ActionButton>
                </div>
              </>
            )}
            {panel === "payee" && (
              <PayeeForm
                asset={asset}
                owner={account.address}
                {...(payee && { current: payee })}
                stage={stage}
                onSubmit={(next) => {
                  void props.onApprovePayee(next).then((done) => {
                    if (done) setPanel(null);
                  });
                }}
              />
            )}
            {panel === "removePayee" && payee && (
              <>
                <p>
                  {messages.payees.removeBody} <code>{payee.address}</code>
                </p>
                <div className="actions">
                  <ActionButton
                    stage={stage}
                    className="danger"
                    onClick={() =>
                      void act({
                        kind: "setPayee",
                        vault: account.vaultId,
                        payee: payee.address,
                        allowance: 0n,
                      })
                    }
                  >
                    {messages.payees.remove}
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
  const t = useLanguage().t.dashboard;

  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(id);
    setCopied(true);
  };
  return (
    <p>
      {t.address} {shortAddress(id)}{" "}
      <button type="button" className="link-button" onClick={() => void copy()}>
        {copied ? t.copied : t.copyAddress}
      </button>
    </p>
  );
}

function BotStatus({ state }: { state: BotState }) {
  const { t } = useLanguage();

  const mood: Mood = state === "on" ? "awake" : state === "off" ? "asleep" : "blocked";
  const { label, detail } = t.botStates[state];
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

const PILLS: Record<ActivityEvent["name"], string> = {
  swapped: "pill-gold",
  deposited: "pill-sky",
  withdrawn: "pill-sky",
  policy_set: "pill-mint",
  revoked: "pill-coral",
  payee_set: "pill-mint",
  paid: "pill-gold",
};

/** By contract, never by the name a token gives itself. */
const TOKENS = new Map<string, string>(
  Object.entries(TESTNET.assets).map(([symbol, { contract }]) => [contract, symbol]),
);

function describe(
  event: ActivityEvent,
  t: Messages["activity"],
  names: PayeeName[],
  asset: VaultAsset,
): string {
  const who = (address: string) => {
    const name = names.find((known) => known.address === address);
    return name ? `@${name.handle}` : shortAddress(address);
  };
  switch (event.name) {
    case "swapped":
      return t.swapped(show(event.amount_in), show(event.amount_out));
    case "deposited":
      return t.deposited(show(event.amount), asset);
    case "withdrawn": {
      const token = TOKENS.get(event.token);
      return token
        ? t.withdrawn(show(event.amount), token)
        : t.unknown(String(event.amount), event.token);
    }
    case "policy_set":
      return t.rules(show(event.max_per_trade), asset);
    case "revoked":
      return t.revoked;
    case "payee_set":
      return event.allowance === 0n
        ? t.payeeRemoved(who(event.payee))
        : t.payeeSet(who(event.payee), show(event.allowance), asset);
    case "paid":
      return t.paid(show(event.amount), who(event.payee), asset);
  }
}

type OrderRow = OrderSummary & { name: "order"; at: string };

function Activity({ account }: { account: Account }) {
  const hashes = new Set(account.activity.map((e) => e.txHash));
  const missing = account.orders
    .filter((o) => !o.txHash || !hashes.has(o.txHash))
    .map((o): OrderRow => ({ ...o, name: "order", at: new Date(o.postedAt * 1000).toISOString() }));
  const events = [...account.activity, ...missing].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at),
  );
  const {
    language,
    t: { activity: t },
  } = useLanguage();
  const time = new Intl.DateTimeFormat(language, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <section className="card white" aria-labelledby="activity-title">
      <h2 id="activity-title">{t.title}</h2>
      {events.length === 0 ? (
        !account.activityUnavailable && <p>{t.empty}</p>
      ) : (
        <ul className="activity">
          {events.slice(0, 8).map((event) => {
            return (
              <li key={event.name + String(event.id)}>
                <div>
                  <strong>
                    {event.name !== "order"
                      ? describe(event, t, account.payeeNames, account.asset)
                      : event.status === "confirmed" && event.amountOut !== null
                        ? event.payeeHandle
                          ? t.paid(show(event.amountIn), `@${event.payeeHandle}`, account.asset)
                          : t.swapped(show(event.amountIn), show(event.amountOut))
                        : `${t.states[event.status]} · ${show(event.amountIn)} ${account.asset}${event.payeeHandle ? ` → @${event.payeeHandle}` : ""}`}
                  </strong>
                  <br />
                  {event.txHash ? (
                    <a href={transactionUrl(event.txHash)} target="_blank" rel="noreferrer">
                      {time.format(new Date(event.at))}&nbsp;
                      <Icon name="out" />
                      <span className="visually-hidden"> {t.see}</span>
                    </a>
                  ) : (
                    time.format(new Date(event.at))
                  )}
                </div>
                {event.name === "order" ? (
                  <span className="pill pill-grey">{t.states[event.status]}</span>
                ) : (
                  <span className={`pill ${PILLS[event.name]}`}>{t.labels[event.name]}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
