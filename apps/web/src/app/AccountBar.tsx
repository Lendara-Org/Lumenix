import { useState } from "react";
import { useLanguage } from "../i18n/language.tsx";
import { transactionUrl } from "./text.ts";
import type { Account, Stage } from "./useAccount.ts";

interface AccountBarProps {
  account: Account | null;
  stage: Stage | null;
  pendingHash: string | null;
  onRefresh: () => Promise<boolean>;
  onLogin: () => void;
  onLogout: () => void;
}

/** When the page was read, and the session. It sits under the title of each screen. */
export function AccountBar({ account, stage, pendingHash, ...on }: AccountBarProps) {
  const { language, t: messages } = useLanguage();
  const t = messages.dashboard;
  const [refreshing, setRefreshing] = useState(false);
  const time = new Intl.DateTimeFormat(language, { timeStyle: "medium" });

  const refresh = async () => {
    setRefreshing(true);
    // Too fast to be seen, it would look as if nothing had happened.
    await Promise.all([on.onRefresh(), new Promise((done) => setTimeout(done, 500))]);
    setRefreshing(false);
  };
  return (
    <div className="account-bar">
      <p>
        <span role="status">
          {refreshing
            ? t.refreshing
            : account && t.updated(time.format(new Date(account.readAt * 1000)))}
        </span>
        <button
          type="button"
          className="link-button"
          disabled={!!stage || refreshing}
          onClick={() => void refresh()}
        >
          {t.refresh}
        </button>
        {account?.bot && !account.signedIn && (
          <button type="button" className="link-button" disabled={!!stage} onClick={on.onLogin}>
            {t.login}
          </button>
        )}
        <button type="button" className="link-button" disabled={!!stage} onClick={on.onLogout}>
          {t.logout}
        </button>
      </p>
      {pendingHash && (
        <p className="problem" role="status">
          {messages.errors.unconfirmed}{" "}
          <a href={transactionUrl(pendingHash)} target="_blank" rel="noreferrer">
            {t.seeIt}
          </a>
        </p>
      )}
    </div>
  );
}
