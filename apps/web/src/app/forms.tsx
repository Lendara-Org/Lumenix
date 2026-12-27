import { formatAmount, parseAmount } from "@peep/shared";
import type { Rules } from "@peep/stellar";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { DECIMALS, ONE, show } from "./text.ts";
import type { Stage } from "./useAccount.ts";

const STAGES: Record<Stage, string> = {
  preparing: "Getting it ready…",
  signing: "Confirm in your wallet…",
  confirming: "Waiting for Stellar…",
};

interface ActionButtonProps {
  stage: Stage | null;
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}

/** Submits its form unless it has its own click. */
export function ActionButton({ stage, children, onClick, disabled, className }: ActionButtonProps) {
  return (
    <button
      type={onClick ? "button" : "submit"}
      className={`button ${className ?? ""}`}
      disabled={stage !== null || disabled}
      onClick={onClick}
    >
      {stage ? STAGES[stage] : children}
    </button>
  );
}

/** Null for anything that is not a positive amount. */
export function readAmount(text: string): bigint | null {
  try {
    return parseAmount(text.trim(), DECIMALS);
  } catch {
    return null;
  }
}

interface AmountFormProps {
  verb: string;
  max: bigint;
  /** Where the limit comes from, such as "In your vault". */
  maxLabel: string;
  initial?: string;
  stage: Stage | null;
  onSubmit: (amount: bigint) => void;
}

export function AmountForm({ verb, max, maxLabel, initial, stage, onSubmit }: AmountFormProps) {
  const [text, setText] = useState(initial ?? "");
  const amount = readAmount(text);
  const error =
    text === ""
      ? null
      : amount === null
        ? "Use a plain number, such as 2 or 2.5."
        : amount > max
          ? `The most you can use is ${show(max)} XLM.`
          : null;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (amount !== null && !error) onSubmit(amount);
  };
  return (
    <form className="form" onSubmit={submit}>
      <label className="field">
        <span>Amount in XLM</span>
        <input
          inputMode="decimal"
          autoComplete="off"
          value={text}
          aria-invalid={error !== null}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
        <small role={error ? "alert" : undefined}>{error ?? `${maxLabel}: ${show(max)} XLM`}</small>
      </label>
      <div className="actions">
        <ActionButton stage={stage} disabled={amount === null || error !== null}>
          {verb}
        </ActionButton>
        <button
          type="button"
          className="button outline"
          disabled={max === 0n}
          onClick={() => {
            setText(formatAmount(max, DECIMALS));
          }}
        >
          Use all
        </button>
      </div>
    </form>
  );
}

const DAY = 86_400;
const DURATIONS = [1, 7, 30];

interface RulesFormProps {
  /** The bot's account. Without it there is nobody to give permission to. */
  operator: string | null;
  price: bigint | null;
  current?: { maxPerTrade: bigint; budget: bigint };
  stage: Stage | null;
  onSubmit: (rules: Rules) => void;
}

export function RulesForm({ operator, price, current, stage, onSubmit }: RulesFormProps) {
  const [max, setMax] = useState(current ? formatAmount(current.maxPerTrade, DECIMALS) : "3");
  const [budget, setBudget] = useState(current ? formatAmount(current.budget, DECIMALS) : "10");
  // Leaves room for the price to move 10% before swaps stop.
  const [rate, setRate] = useState(price ? String((price * 9n) / 10n / ONE) : "");
  const [days, setDays] = useState(7);

  const maxAmount = readAmount(max);
  const budgetAmount = readAmount(budget);
  const minRate = /^\d{1,12}$/.test(rate) ? BigInt(rate) : 0n;
  const errors = {
    max: maxAmount === null ? "Use a number greater than zero." : null,
    budget:
      budgetAmount === null
        ? "Use a number greater than zero."
        : maxAmount !== null && budgetAmount < maxAmount
          ? "It can’t be less than one swap."
          : null,
    rate:
      minRate === 0n
        ? "Use a whole number greater than zero."
        : price !== null && minRate * ONE > price
          ? "Above today’s price, so swaps would be blocked."
          : null,
  };

  if (!operator) {
    return (
      <p className="problem" role="alert">
        Peep’s bot is not running, so there is no account to give permission to. Start the API with
        its key and reload.
      </p>
    );
  }

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (maxAmount === null || budgetAmount === null || errors.budget || minRate === 0n) return;
    onSubmit({
      operator,
      maxPerTrade: maxAmount,
      budget: budgetAmount,
      minRate,
      validUntil: Math.floor(Date.now() / 1000) + days * DAY,
    });
  };
  return (
    <form className="form" onSubmit={submit}>
      <div className="form-pair">
        <TextField
          label="Max per swap, in XLM"
          hint="The biggest single swap"
          value={max}
          error={errors.max}
          onChange={setMax}
        />
        <TextField
          label="Total budget, in XLM"
          hint="All swaps together"
          value={budget}
          error={errors.budget}
          onChange={setBudget}
        />
      </div>
      <TextField
        label="Lowest price: AQUA for each XLM"
        hint={price ? `Today 1 XLM gets about ${show(price)} AQUA` : "Swaps below it are blocked"}
        value={rate}
        error={errors.rate}
        onChange={setRate}
      />
      <fieldset className="choices">
        <legend>Rules end in</legend>
        {DURATIONS.map((option) => (
          <label key={option}>
            <input
              type="radio"
              name="days"
              checked={days === option}
              onChange={() => {
                setDays(option);
              }}
            />
            {option === 1 ? "1 day" : `${String(option)} days`}
          </label>
        ))}
      </fieldset>
      <div className="actions">
        <ActionButton
          stage={stage}
          disabled={errors.max !== null || errors.budget !== null || minRate === 0n}
        >
          Save rules
        </ActionButton>
      </div>
    </form>
  );
}

interface TextFieldProps {
  label: string;
  hint: string;
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}

function TextField({ label, hint, value, error, onChange }: TextFieldProps) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        inputMode="decimal"
        autoComplete="off"
        value={value}
        aria-invalid={error !== null}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <small role={error ? "alert" : undefined}>{error ?? hint}</small>
    </label>
  );
}
