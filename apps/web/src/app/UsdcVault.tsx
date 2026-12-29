import { useLanguage } from "../i18n/language.tsx";
import { show } from "./text.ts";
import type { Account, Stage } from "./useAccount.ts";

interface UsdcVaultProps {
  account: Account;
  stage: Stage | null;
  onCreate: () => void;
  onOpenUsdc: () => void;
  onOpenXlm: () => void;
}

/** The way between the vault that swaps XLM and the one that pays in USDC. */
export function UsdcVault({ account, stage, ...on }: UsdcVaultProps) {
  const t = useLanguage().t.usdc;
  const { asset, usdc } = account;
  if (asset === "XLM" && !usdc) return null;
  const [text, label, onClick] =
    asset === "USDC"
      ? [t.back, t.openXlm, on.onOpenXlm]
      : usdc?.vault
        ? [t.have(show(usdc.balance)), t.open, on.onOpenUsdc]
        : [t.offer, t.create, on.onCreate];
  return (
    <p className="other-vault">
      <span>{text}</span>
      <button type="button" className="link-button" disabled={stage !== null} onClick={onClick}>
        {label}
      </button>
    </p>
  );
}
