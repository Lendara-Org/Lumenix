import { useLanguage } from "../i18n/language.tsx";
import { Icon } from "../ui/Icon.tsx";
import { ActionButton } from "./forms.tsx";
import type { Account, Stage } from "./useAccount.ts";

interface XAccountProps {
  account: Account;
  stage: Stage | null;
  onLink: () => void;
  onUnlink: () => void;
}

/** Tells Peep whose posts may ask this vault for a swap. */
export function XAccount({ account, stage, onLink, onUnlink }: XAccountProps) {
  const t = useLanguage().t.x;
  const { xHandle, bot } = account;
  return (
    <section className="card white" aria-labelledby="x-title">
      <div className="card-head">
        <h2 id="x-title">{t.title}</h2>
        {!xHandle && (
          <span className="pill pill-coral">{account.signedIn ? t.notLinked : t.unknown}</span>
        )}
      </div>
      {xHandle ? (
        <>
          <p className={`verdict ${account.staleLink ? "no" : "yes"}`} role="status">
            <Icon name={account.staleLink ? "cross" : "check"} />
            {account.staleLink ? t.relink(xHandle) : t.linked(xHandle)}
          </p>
          <p>{account.staleLink ? t.stale : t.linkedBody}</p>
          <div className="actions">
            {account.staleLink && bot?.canLinkX && (
              <ActionButton stage={stage} onClick={onLink}>
                {t.link}
              </ActionButton>
            )}
            <button
              type="button"
              className="link-button"
              disabled={stage !== null}
              onClick={onUnlink}
            >
              {t.unlink}
            </button>
          </div>
        </>
      ) : bot?.canLinkX ? (
        <>
          <p>{t.body}</p>
          <div className="actions">
            <ActionButton stage={stage} onClick={onLink}>
              {t.link}
            </ActionButton>
          </div>
          <small>{t.note}</small>
        </>
      ) : (
        <>
          <p>{t.body}</p>
          <span className="pill pill-grey">{t.unavailable}</span>
        </>
      )}
    </section>
  );
}
