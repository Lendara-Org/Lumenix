import { useState } from "react";
import { useLanguage } from "../i18n/language.tsx";
import type { Account, Stage } from "./useAccount.ts";

interface VaultTabsProps {
  account: Account;
  stage: Stage | null;
  onCreate: () => void;
  onOpenUsdc: () => void;
  onOpenXlm: () => void;
}

/** One vault swaps XLM and the other pays in USDC. */
export function VaultTabs({ account, stage, ...on }: VaultTabsProps) {
  const { t: messages } = useLanguage();
  const t = messages.vaultTabs;
  const [creating, setCreating] = useState(false);
  const { asset, usdc } = account;
  if (asset === "XLM" && !usdc) return null;
  const missing = asset === "XLM" && !usdc?.vault;
  const tabs = [
    { name: "XLM", note: t.xlm, open: on.onOpenXlm },
    {
      name: missing ? t.create : "USDC",
      note: creating && stage ? messages.forms.stages[stage] : t.usdc,
      open: missing ? on.onCreate : on.onOpenUsdc,
    },
  ];
  return (
    <nav className="vault-tabs" aria-label={t.label}>
      {tabs.map(({ name, note, open }, index) => {
        const current = (asset === "USDC") === (index === 1);
        return (
          <button
            key={index}
            type="button"
            aria-current={current ? "true" : undefined}
            disabled={stage !== null}
            onClick={() => {
              if (current) return;
              setCreating(missing);
              open();
            }}
          >
            <strong>{name}</strong> <span>{note}</span>
          </button>
        );
      })}
    </nav>
  );
}
