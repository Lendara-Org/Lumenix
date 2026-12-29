import { replacementVaultAddress } from "@peep/stellar";
import { useLanguage } from "../i18n/language.tsx";
import { show } from "./text.ts";
import type { Account, Stage } from "./useAccount.ts";

interface OtherVaultProps {
  account: Account;
  stage: Stage | null;
  onOpen: (id: string) => void;
}

/** A wallet that replaced its vault must be able to reach both. */
export function OtherVault({ account: { address, other }, stage, onOpen }: OtherVaultProps) {
  const t = useLanguage().t.otherVault;
  if (!other) return null;
  const isNew = other.id === replacementVaultAddress(address);
  const on = other.vault.policy?.enabled ?? false;
  // An old vault with no money and no permission needs nothing from its owner.
  if (!isNew && !on && other.xlm === 0n) return null;
  return (
    <p className="other-vault">
      <span>{isNew ? t.hasNew : other.xlm > 0n ? t.hasOld(show(other.xlm)) : t.oldOn}</span>
      <button
        type="button"
        className="button outline"
        disabled={stage !== null}
        onClick={() => {
          onOpen(other.id);
        }}
      >
        {isNew ? t.openNew : t.openOld}
      </button>
    </p>
  );
}
