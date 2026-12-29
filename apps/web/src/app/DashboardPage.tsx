import { useLanguage } from "../i18n/language.tsx";
import { useCallback, useState } from "react";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";
import { Footer, Header } from "../ui/Shell.tsx";
import { Overview } from "./Overview.tsx";
import { liveServices, type Services } from "./services.ts";
import { Setup, stepsDone } from "./Setup.tsx";
import { explain, shortAddress, transactionUrl } from "./text.ts";
import { OtherVault } from "./OtherVault.tsx";
import { useAccount } from "./useAccount.ts";

export default function DashboardPage({ services: given }: { services?: Services }) {
  const [services] = useState(() => given ?? liveServices());
  const quote = useCallback((amount: bigint) => services.stellar.quote(amount), [services]);
  const session = useAccount(services);
  const { account, stage, lastHash, connected } = session;
  const { t } = useLanguage();
  const problem = session.problem && explain(session.problem.error, t);

  return (
    <>
      <Header>
        <span className="pill pill-sky hide-small">{t.dashboard.network}</span>
        {account && (
          <span className="pill pill-grey" title={account.address}>
            <Icon name="wallet" /> {shortAddress(account.address)}
          </span>
        )}
        {account?.xHandle && <span className="pill pill-grey hide-small">@{account.xHandle}</span>}
      </Header>

      {connected && (
        <section className="wrap identity" aria-label={t.dashboard.manage}>
          <div className="actions">
            <button
              className="link-button"
              disabled={!!stage}
              onClick={() => void session.refresh(connected)}
            >
              {t.dashboard.refresh}
            </button>
            {account?.bot && (
              <button
                className="link-button"
                disabled={!!stage}
                onClick={() =>
                  void (account.signedIn ? session.logout(connected) : session.login(connected))
                }
              >
                {account.signedIn ? t.dashboard.logout : t.dashboard.login}
              </button>
            )}
          </div>
          {session.pendingHash && (
            <p role="status">
              {t.errors.unconfirmed}{" "}
              <a href={transactionUrl(session.pendingHash)} target="_blank" rel="noreferrer">
                {session.pendingHash}
              </a>
            </p>
          )}
        </section>
      )}
      {account && (
        <OtherVault
          account={account}
          stage={stage}
          onOpen={(id) => void session.selectVault(account.address, id)}
        />
      )}
      {session.status === "restoring" ? (
        <div className="loading-page" role="status">
          <Mascot className="mascot-hop" />
          <p>{t.dashboard.searching}</p>
        </div>
      ) : account?.vault &&
        (stepsDone(account) === 5 ||
          account.vaultXlm > 0n ||
          (account.vault.policy &&
            (account.wallet.aqua === null || !account.vault.policy.enabled))) ? (
        <Overview
          key={account.vaultId + (session.recoveredHash ?? "")}
          account={account}
          vault={account.vault}
          stage={stage}
          problem={problem}
          quote={quote}
          onAction={(action) => session.run(account.address, action)}
          onApprovePayee={(payee) => session.approvePayee(account.address, account.vaultId, payee)}
          onReplaceVault={() => void session.replaceVault(account.address, account.vaultId)}
          onLinkX={() => void session.linkX(account.address)}
          onUnlinkX={() => void session.unlinkX(account.address)}
          onClearProblem={session.clearProblem}
        />
      ) : (
        <Setup
          account={account}
          stage={stage}
          problem={problem}
          onConnect={() => void session.connect()}
          onFund={() => {
            if (account) void session.fund(account.address);
          }}
          onAction={(action) => {
            if (account) void session.run(account.address, action);
          }}
        />
      )}

      {connected && (
        <section className="wrap vault-manage">
          <details>
            <summary>{t.dashboard.manage}</summary>
            <dl>
              <dt>{t.dashboard.owner}</dt>
              <dd>
                <code>{connected}</code>
              </dd>
              {account && (
                <>
                  <dt>{t.dashboard.address}</dt>
                  <dd>
                    <code>{account.vaultId}</code>
                  </dd>
                </>
              )}
            </dl>
            <form
              className="form"
              onSubmit={(e) => {
                e.preventDefault();
                const id = new FormData(e.currentTarget).get("vault");
                if (typeof id === "string" && id.trim())
                  void session.selectVault(connected, id.trim());
              }}
            >
              <label className="field">
                {t.dashboard.recover}
                <input name="vault" required autoComplete="off" />
              </label>
              <button className="button outline" disabled={!!stage}>
                {t.dashboard.verify}
              </button>
            </form>
          </details>
        </section>
      )}

      {lastHash && (
        <div key={lastHash} className="toast" role="status">
          <Mascot mood="happy" />
          <span>
            {t.dashboard.confirmed}{" "}
            <a href={transactionUrl(lastHash)} target="_blank" rel="noreferrer">
              {" "}
              {t.dashboard.seeIt}{" "}
            </a>
          </span>
          <button
            type="button"
            className="round-button"
            aria-label={t.dashboard.dismiss}
            onClick={session.dismissHash}
          >
            <Icon name="cross" />
          </button>
        </div>
      )}
      <Footer />
    </>
  );
}
