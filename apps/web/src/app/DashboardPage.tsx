import { useLanguage } from "../i18n/language.tsx";
import { useCallback, useState } from "react";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";
import { Footer, Header } from "../ui/Shell.tsx";
import { Overview } from "./Overview.tsx";
import { liveServices, type Services } from "./services.ts";
import { Setup, stepsDone } from "./Setup.tsx";
import { explain, shortAddress, transactionUrl } from "./text.ts";
import { useAccount } from "./useAccount.ts";

export default function DashboardPage({ services: given }: { services?: Services }) {
  const [services] = useState(() => given ?? liveServices());
  const quote = useCallback((amount: bigint) => services.stellar.quote(amount), [services]);
  const session = useAccount(services);
  const { account, stage, lastHash } = session;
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

      {session.status === "restoring" ? (
        <div className="loading-page" role="status">
          <Mascot className="mascot-hop" />
          <p>{t.dashboard.searching}</p>
        </div>
      ) : account?.vault && stepsDone(account) === 5 ? (
        <Overview
          account={account}
          vault={account.vault}
          stage={stage}
          problem={problem}
          quote={quote}
          onAction={(action) => session.run(account.address, action)}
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
