import { useLanguage } from "../i18n/language.tsx";
import { formatAmount, parseAmount } from "@peep/shared";
import { NO_SWAPS_RATE, TESTNET, type Rules, type VaultAsset } from "@peep/stellar";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { DECIMALS, ONE, show } from "./text.ts";
import type { Stage } from "./useAccount.ts";

interface ActionButtonProps {
  stage: Stage | null;
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}

/** Submits its form unless it has its own click. */
export function ActionButton({ stage, children, onClick, disabled, className }: ActionButtonProps) {
  const { t } = useLanguage();

  return (
    <button
      type={onClick ? "button" : "submit"}
      className={`button ${className ?? ""}`}
      disabled={stage !== null || disabled}
      onClick={onClick}
    >
      {stage ? t.forms.stages[stage] : children}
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
  asset?: VaultAsset;
  initial?: string;
  stage: Stage | null;
  onSubmit: (amount: bigint) => void;
}

export function AmountForm({
  verb,
  max,
  maxLabel,
  asset = "XLM",
  initial,
  stage,
  onSubmit,
}: AmountFormProps) {
  const t = useLanguage().t.forms;

  const [text, setText] = useState(initial ?? "");
  const amount = readAmount(text);
  const error =
    text === ""
      ? null
      : amount === null
        ? t.badAmount
        : amount > max
          ? t.tooMuch(show(max), asset)
          : null;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (amount !== null && !error) onSubmit(amount);
  };
  return (
    <form className="form" onSubmit={submit}>
      <label className="field">
        <span>{t.amount(asset)}</span>
        <input
          inputMode="decimal"
          autoComplete="off"
          value={text}
          aria-invalid={error !== null}
          onChange={(event) => {
            setText(event.target.value);
          }}
        />
        <small role={error ? "alert" : undefined}>
          {error ?? `${maxLabel}: ${show(max)} ${asset}`}
        </small>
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
          {t.useAll}
        </button>
      </div>
    </form>
  );
}

const DAY = 86_400;
const DURATIONS = [1, 7, 30];

interface RulesFormProps {
  asset?: VaultAsset;
  /** The bot's account. Without it there is nobody to give permission to. */
  operator: string | null;
  price: bigint | null;
  current?: { maxPerTrade: bigint; budget: bigint; rate: string; expires: number };
  stage: Stage | null;
  onSubmit: (rules: Rules) => void;
}

export function RulesForm({
  asset = "XLM",
  operator,
  price,
  current,
  stage,
  onSubmit,
}: RulesFormProps) {
  const { t: messages } = useLanguage();
  const t = messages.forms;

  const [max, setMax] = useState(current ? formatAmount(current.maxPerTrade, DECIMALS) : "3");
  const [budget, setBudget] = useState(current ? formatAmount(current.budget, DECIMALS) : "10");
  // Leaves room for the price to move 10% before swaps stop.
  const [rate, setRate] = useState(
    current?.rate ?? (price ? String((price * 9n) / 10n / ONE) : ""),
  );
  const [start] = useState(() => Math.floor(Date.now() / 1000));
  const keep = current && current.expires > start;
  const [days, setDays] = useState(keep ? 0 : 7);
  const validUntil = current && days === 0 ? current.expires : start + days * DAY;

  const maxAmount = readAmount(max);
  const budgetAmount = readAmount(budget);
  const swaps = asset === "XLM";
  const minRate = !swaps ? NO_SWAPS_RATE : /^\d{1,12}$/.test(rate) ? BigInt(rate) : 0n;
  const overflow = maxAmount !== null && maxAmount * minRate >= 1n << 127n;
  const errors = {
    max: maxAmount === null ? t.positive : null,
    budget:
      budgetAmount === null
        ? t.positive
        : maxAmount !== null && budgetAmount < maxAmount
          ? t.budgetTooLow
          : null,
    rate: overflow
      ? t.overflow
      : minRate === 0n
        ? t.whole
        : swaps && price !== null && minRate * ONE > price
          ? t.rateTooHigh
          : null,
  };

  if (operator !== TESTNET.operator) {
    return (
      <p className="problem" role="alert">
        {operator ? t.wrongOperator : t.noBot}
      </p>
    );
  }

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (
      maxAmount === null ||
      budgetAmount === null ||
      stage ||
      overflow ||
      errors.budget ||
      minRate === 0n
    )
      return;
    onSubmit({
      operator,
      maxPerTrade: maxAmount,
      budget: budgetAmount,
      minRate,
      validUntil,
    });
  };
  return (
    <form className="form" onSubmit={submit}>
      <div className="form-pair">
        <TextField
          label={t.max(asset)}
          hint={t.maxHint}
          value={max}
          error={errors.max}
          onChange={setMax}
        />
        <TextField
          label={t.budget(asset)}
          hint={t.budgetHint}
          value={budget}
          error={errors.budget}
          onChange={setBudget}
        />
      </div>
      {swaps && (
        <TextField
          label={t.rate}
          hint={price ? t.rateToday(show(price)) : t.rateHint}
          value={rate}
          error={errors.rate}
          onChange={setRate}
        />
      )}
      <fieldset className="choices">
        <legend>{t.ends}</legend>
        {keep && (
          <label>
            <input
              type="radio"
              name="days"
              checked={days === 0}
              onChange={() => {
                setDays(0);
              }}
            />
            {t.keep}
          </label>
        )}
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
            {messages.units.day(option)}
          </label>
        ))}
      </fieldset>
      <p className="identity">
        {t.operator} <code>{operator}</code>
        <br />
        {t.expiry} {new Date(validUntil * 1000).toISOString()}
      </p>
      <small>{swaps ? t.permission : messages.usdc.permission}</small>
      <div className="actions">
        <ActionButton
          stage={stage}
          disabled={overflow || errors.max !== null || errors.budget !== null || minRate === 0n}
        >
          {t.save}
        </ActionButton>
      </div>
    </form>
  );
}

interface TextFieldProps {
  inputMode?: "decimal" | "text";
  readOnly?: boolean;
  label: string;
  hint: string;
  value: string;
  error: string | null;
  onChange: (value: string) => void;
}

export function TextField({
  label,
  hint,
  value,
  error,
  inputMode = "decimal",
  readOnly,
  onChange,
}: TextFieldProps) {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        inputMode={inputMode}
        readOnly={readOnly}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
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
