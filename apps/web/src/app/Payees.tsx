import { formatAmount } from "@peep/shared";
import { isWallet, supportsPayments, type Vault } from "@peep/stellar";
import { useState, type SyntheticEvent } from "react";
import { useLanguage } from "../i18n/language.tsx";
import { ActionButton, readAmount, TextField } from "./forms.tsx";
import { DECIMALS, shortAddress, show } from "./text.ts";
import type { Account, Stage } from "./useAccount.ts";

export interface Payee {
  /** Null when only the vault knows this address. */
  handle: string | null;
  address: string;
  /** XLM it may still receive. */
  allowance: bigint;
}

export interface NewPayee {
  handle: string;
  address: string;
  allowance: bigint;
}

/** The vault decides who can be paid. The API only adds the names. */
export function approvedPayees(account: Account, vault: Vault): Payee[] {
  return Object.entries(vault.payees)
    .map(([address, allowance]) => ({
      address,
      allowance,
      handle: account.payeeNames.find((name) => name.address === address)?.handle ?? null,
    }))
    .sort((a, b) => (a.handle ?? "~").localeCompare(b.handle ?? "~"));
}

interface PayeesProps {
  account: Account;
  vault: Vault;
  stage: Stage | null;
  onReplaceVault: () => void;
  onAdd: () => void;
  onChange: (payee: Payee) => void;
  onRemove: (payee: Payee) => void;
}

export function Payees({ account, vault, stage, onAdd, ...on }: PayeesProps) {
  const { onChange, onRemove, onReplaceVault } = on;
  const t = useLanguage().t.payees;
  if (!account.bot?.payments) return null;
  const canPay = supportsPayments(vault);
  const payees = canPay ? approvedPayees(account, vault) : [];
  const named = payees.find((payee) => payee.handle && payee.allowance > 0n);
  return (
    <section className="card white" aria-labelledby="payees-title">
      <h2 id="payees-title">{t.title}</h2>
      <p>{canPay ? t.body : t.oldVault}</p>
      {payees.length > 0 && (
        <ul className="activity">
          {payees.map((payee) => {
            const name = payee.handle ? `@${payee.handle}` : shortAddress(payee.address);
            return (
              <li key={payee.address}>
                <div>
                  <strong>{name}</strong>
                  <br />
                  {payee.handle && (
                    <>
                      <span title={payee.address}>{shortAddress(payee.address)}</span> ·{" "}
                    </>
                  )}
                  {t.left(show(payee.allowance))}
                </div>
                <div className="actions">
                  <button
                    type="button"
                    className="link-button"
                    aria-label={`${t.change} ${name}`}
                    disabled={stage !== null}
                    onClick={() => {
                      onChange(payee);
                    }}
                  >
                    {t.change}
                  </button>
                  <button
                    type="button"
                    className="link-button"
                    aria-label={`${t.remove} ${name}`}
                    disabled={stage !== null}
                    onClick={() => {
                      onRemove(payee);
                    }}
                  >
                    {t.remove}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {!canPay && !account.other && (
        <div className="actions">
          <ActionButton stage={stage} onClick={onReplaceVault}>
            {t.newVault}
          </ActionButton>
        </div>
      )}
      {canPay && (
        <div className="actions">
          <button type="button" className="button" disabled={stage !== null} onClick={onAdd}>
            {t.add}
          </button>
        </div>
      )}
      {named?.handle && (
        <p>
          {t.example}{" "}
          <code>
            @{account.bot.handle} send 1 XLM to @{named.handle}
          </code>
        </p>
      )}
    </section>
  );
}

interface PayeeFormProps {
  owner: string;
  current?: Payee;
  stage: Stage | null;
  onSubmit: (payee: NewPayee) => void;
}

export function PayeeForm({ owner, current, stage, onSubmit }: PayeeFormProps) {
  const t = useLanguage().t.payees;
  const [handle, setHandle] = useState(current?.handle ?? "");
  const [address, setAddress] = useState(current?.address ?? "");
  const [limit, setLimit] = useState(
    current && current.allowance > 0n ? formatAmount(current.allowance, DECIMALS) : "5",
  );
  const [sure, setSure] = useState(false);

  const name = handle.trim().replace(/^@/, "");
  const wallet = address.trim();
  const allowance = readAmount(limit);
  const errors = {
    handle: /^\w{1,15}$/.test(name) ? null : t.badHandle,
    address: isWallet(wallet) && wallet !== owner ? null : t.badAddress,
    limit: allowance === null ? t.badLimit : null,
  };
  const valid = !errors.handle && !errors.address && allowance !== null;

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (valid && sure && !stage) onSubmit({ handle: name, address: wallet, allowance });
  };
  return (
    <form className="form" onSubmit={submit}>
      <TextField
        label={t.handle}
        hint={t.handleHint}
        value={handle}
        error={handle ? errors.handle : null}
        inputMode="text"
        readOnly={!!current?.handle}
        onChange={setHandle}
      />
      <TextField
        label={t.address}
        hint={t.addressHint}
        value={address}
        error={address ? errors.address : null}
        inputMode="text"
        readOnly={current !== undefined}
        onChange={(value) => {
          setAddress(value);
          setSure(false);
        }}
      />
      <TextField
        label={t.limit}
        hint={t.limitHint}
        value={limit}
        error={errors.limit}
        onChange={setLimit}
      />
      {valid && (
        <label className="confirm">
          <input
            type="checkbox"
            checked={sure}
            onChange={(event) => {
              setSure(event.target.checked);
            }}
          />
          <span>
            {t.confirm(name)} <code>{wallet}</code>
          </span>
        </label>
      )}
      <small>{t.warning}</small>
      <div className="actions">
        <ActionButton stage={stage} disabled={!valid || !sure}>
          {t.approve}
        </ActionButton>
      </div>
    </form>
  );
}
