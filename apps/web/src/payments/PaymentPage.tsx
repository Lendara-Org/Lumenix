import { formatAmount, parseAmount } from "@peep/shared";
import { useState, useEffect, useRef } from "react";
import { useLanguage } from "../i18n/language.tsx";
import type { Messages } from "../i18n/en.ts";
import { Header } from "../ui/Shell.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";
import { client, type Payment, type Account, type Role } from "./client.ts";
import "./payments.css";

type Copy = Messages["payments"];
type ErrorKey = keyof Copy["errors"];
type Run = (task: () => Promise<Account>, focus?: "first" | "current" | "sign") => void;
const roles: Role[] = ["Sol", "Luna", "Nico"];
const fee = 10_000n;
const xlm = (units: string | bigint) => formatAmount(BigInt(units), 7) + " XLM";
const short = (id: string) => id.slice(0, 7) + "…" + id.slice(-5);
const problems = new Map<string, ErrorKey>([
  ["NOT_ALLOWED", "denied"],
  ["NOT_FOUND", "stale"],
  ["FORBIDDEN", "denied"],
  ["INVALID", "invalid"],
  ["IDENTITY_CHANGED", "stale"],
  ["CONFLICT", "stale"],
  ["STALE", "stale"],
  ["EXPIRED", "expired"],
  ["SIGNATURE", "signature"],
  ["INSUFFICIENT_FUNDS", "funds"],
  ["NO_SESSION", "session"],
  ["BUSY", "busy"],
  ["UNKNOWN", "check"],
  ["NETWORK", "check"],
]);

function Profiles({ role, connect }: { role: Role | undefined; connect: (name: Role) => void }) {
  const {
    t: { payments: t },
  } = useLanguage();
  return (
    <div className="pay-profiles" role="group" aria-label={role ? t.profile : t.choose}>
      {roles.map((name) => (
        <button
          key={name}
          type="button"
          aria-pressed={role === name}
          disabled={role === name}
          onClick={() => {
            connect(name);
          }}
        >
          <span aria-hidden="true" className={"pay-avatar pay-" + name}>
            {name[0]}
          </span>
          <span>
            <strong>{name}</strong>
            {!role && <small>{t[name]}</small>}
          </span>
          {!role && <Icon name="arrow" />}
        </button>
      ))}
    </div>
  );
}

function Compose({ run }: { run: Run }) {
  const {
    t: { payments: t },
  } = useLanguage();
  const [recipient, setRecipient] = useState(client.demo ? "@luna_demo" : "");
  const [input, setInput] = useState(client.demo ? "2" : "");
  const [error, setError] = useState<ErrorKey | null>(null);
  const attempt = useRef<{ handle: string; decimal: string; key: string } | null>(null);
  function review() {
    const handle = recipient.trim().replace(/^@/, "").toLowerCase();
    if (!/^[a-z0-9_]{1,15}$/.test(handle) || (client.demo && handle === "sol_demo")) {
      setError("handle");
      return;
    }
    let decimal: string;
    try {
      decimal = formatAmount(parseAmount(input.trim().replace(",", "."), 7), 7);
    } catch {
      setError("amount");
      return;
    }
    setError(null);
    // A lost response must not create a second invitation on a retry.
    if (attempt.current?.handle !== handle || attempt.current.decimal !== decimal)
      attempt.current = { handle, decimal, key: crypto.randomUUID() };
    const { key } = attempt.current;
    run(() => client.create(handle, decimal, key), "first");
  }
  return (
    <form
      className="pay-stack"
      onSubmit={(event) => {
        event.preventDefault();
        review();
      }}
    >
      <h2>{t.send}</h2>
      <label>
        {t.handle}
        <input
          autoCapitalize="off"
          spellCheck={false}
          autoComplete="off"
          value={recipient}
          placeholder="@"
          aria-invalid={error === "handle"}
          onChange={(e) => {
            setRecipient(e.target.value);
            setError(null);
          }}
        />
      </label>
      {client.demo && (
        <div className="pay-examples">
          {["Luna", "Nico"].map((name) => (
            <button
              key={name}
              type="button"
              onClick={() => {
                setRecipient("@" + name.toLowerCase() + "_demo");
                setError(null);
              }}
            >
              <i className={"pay-" + name} />@{name.toLowerCase()}_demo
            </button>
          ))}
        </div>
      )}
      <label>
        {t.amount}
        <span className="pay-amount">
          <input
            inputMode="decimal"
            maxLength={30}
            value={input}
            placeholder="0.00"
            aria-invalid={error === "amount"}
            onChange={(e) => {
              setInput(e.target.value);
              setError(null);
            }}
          />
          <b>XLM</b>
        </span>
      </label>
      {error && <p role="alert">{t.errors[error]}</p>}
      <p className="pay-note">{t.reviewHint}</p>
      <button className="button">
        {t.review}
        <Icon name="arrow" />
      </button>
    </form>
  );
}

function Receive({ account, run, role }: { account: Account; run: Run; role: Role }) {
  const {
    t: { payments: t },
  } = useLanguage();
  const [consent, setConsent] = useState(false);
  return account.xId ? (
    <div className="pay-stack">
      <strong>
        <Icon name="check" /> {t.linked} · {t.accountId} {account.xId}
      </strong>
      <p className="pay-note">{t.unlinkHint}</p>
      <button
        className="button outline"
        onClick={() => {
          setConsent(false);
          run(() => client.unlink(), "first");
        }}
      >
        {t.unlink}
      </button>
    </div>
  ) : (
    <div className="pay-stack">
      <h2>{t.receive}</h2>
      {client.demo ? (
        <strong>{role === "Nico" ? "@nico_demo · 202" : "@luna_demo · 101"}</strong>
      ) : (
        <p>{t.linkHint}</p>
      )}
      <code>{account.wallet}</code>
      <label className="pay-consent">
        <input
          type="checkbox"
          checked={consent}
          onChange={(e) => {
            setConsent(e.target.checked);
          }}
        />
        {t.consent}
      </label>
      <button
        className="button"
        disabled={!consent}
        onClick={() => {
          run(() => client.link(), "first");
        }}
      >
        {t.link}
      </button>
    </div>
  );
}

function Invitation({ payment: p }: { payment: Payment }) {
  const {
    t: { payments: t },
  } = useLanguage();
  const [copied, setCopied] = useState<boolean | null>(null);
  const message = t.invitation(p.id);
  async function copy() {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <>
      <p>{t.invited}</p>
      <div className="pay-share">
        <button
          className="button outline"
          onClick={() => {
            void copy();
          }}
        >
          {copied ? t.copied : t.copy}
        </button>
        <p className="pay-note">{t.manual}</p>
        {copied === false && (
          <p role="alert">
            {t.errors.copy} {message}
          </p>
        )}
      </div>
      {client.demo && <strong>{t.recipientStep(p.xId === "101" ? "Luna" : "Nico")}</strong>}
    </>
  );
}

function Receipt({ payment: p, account, run }: { payment: Payment; account: Account; run: Run }) {
  const {
    language,
    t: { payments: t },
  } = useLanguage();
  const sender = p.source === account.wallet;
  const { status, id } = p;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (status !== "invited" && status !== "ready" && status !== "prepared") return;
    const deadline = (p.deadline ?? p.expires) * 1000;
    const timer = setInterval(() => {
      if (Date.now() >= deadline) {
        clearInterval(timer);
        setNow(Date.now());
      }
    }, 500);
    return () => {
      clearInterval(timer);
    };
  }, [p.deadline, p.expires, status]);
  const date = (seconds: number) => new Date(seconds * 1000).toLocaleString(language);
  const expired = now >= p.expires * 1000;
  const prepared = status === "prepared" && p.deadline !== null && now < p.deadline * 1000;
  const canSign = !expired && sender && p.destination && (status === "ready" || prepared);
  const check =
    status === "unknown" || status === "submitting" || (status === "prepared" && !prepared);
  const pending = status === "invited" || status === "ready";
  return (
    <div className="pay-stack">
      <div className="pay-row">
        <h2>{t.details}</h2>
        <span
          className={
            "pill " + (status === "confirmed" ? "pill-mint" : check ? "pill-coral" : "pill-sky")
          }
        >
          {t.status[status]}
        </span>
      </div>
      <div className="pay-recipient">
        <span
          className={"pay-avatar " + (p.xId === "101" ? "pay-Luna" : "pay-Nico")}
          aria-hidden="true"
        >
          {p.handle[0]?.toUpperCase()}
        </span>
        <div>
          <strong>@{p.handle}</strong>
          <small>
            {t.accountId} · {p.xId}
          </small>
        </div>
        <b>{xlm(p.amount)}</b>
      </div>
      <dl>
        <div>
          <dt>{t.from}</dt>
          <dd>
            <code>{p.source}</code>
          </dd>
        </div>
        {p.destination && (
          <div>
            <dt>{t.destination}</dt>
            <dd>
              <code>{p.destination}</code>
            </dd>
          </div>
        )}
        {canSign && (
          <>
            <div>
              <dt>{t.fee}</dt>
              <dd>{xlm(fee)}</dd>
            </div>
            <div>
              <dt>{t.total}</dt>
              <dd>{xlm(BigInt(p.amount) + fee)}</dd>
            </div>
          </>
        )}
        {pending && (
          <div>
            <dt>{t.expires}</dt>
            <dd>{date(p.expires)}</dd>
          </div>
        )}
        {status === "prepared" && p.deadline && (
          <div>
            <dt>{t.deadline}</dt>
            <dd>{date(p.deadline)}</dd>
          </div>
        )}
        <div>
          <dt>{t.reference}</dt>
          <dd>
            <code>{id}</code>
          </dd>
        </div>
        {p.hash && (
          <div>
            <dt>{t.hash}</dt>
            <dd title={p.hash}>
              <code>{short(p.hash)}</code>
            </dd>
          </div>
        )}
      </dl>
      {pending && expired && <p role="alert">{t.errors.expired}</p>}
      {status === "invited" &&
        !expired &&
        (sender ? (
          <Invitation payment={p} />
        ) : (
          <>
            <p>{t.inbox}</p>
            <code>{account.wallet}</code>
            <button
              className="button"
              onClick={() => {
                run(() => client.accept(id));
              }}
            >
              {t.accept}
              <Icon name="arrow" />
            </button>
          </>
        ))}
      {canSign && (
        <>
          <p>{t.authorized}</p>
          <button
            className="button"
            onClick={() => {
              run(() => client.pay(p), "sign");
            }}
          >
            <Icon name="wallet" />
            {client.demo ? t.signDemo : t.sign}
          </button>
        </>
      )}
      {!sender && (status === "ready" || prepared) && !expired && (
        <p>
          {t.waiting} {client.demo && t.solStep}
        </p>
      )}
      {sender && pending && !expired && (
        <button
          className="link-button"
          onClick={() => {
            run(() => client.cancel(id));
          }}
        >
          {t.cancel}
        </button>
      )}
      {check && (
        <>
          <p>{t.unknown}</p>
          {sender && (
            <button
              className="button"
              onClick={() => {
                run(() => client.reconcile(id));
              }}
            >
              {t.reconcile}
            </button>
          )}
        </>
      )}
      {status === "confirmed" && (
        <div className="pay-success">
          <Mascot mood="happy" />
          {client.demo ? t.simulated : t.paid}
        </div>
      )}
    </div>
  );
}

interface Session {
  role: Role;
  account: Account;
  selected: string | null;
}

export default function PaymentPage() {
  const {
    t: { payments: t },
  } = useLanguage();
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<ErrorKey | null>(() =>
    !client.demo && new URLSearchParams(location.search).get("payment") === "failed"
      ? "link"
      : null,
  );
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const role = session?.role;
  const account = session?.account;
  const selected = account?.payments.find((p) => p.id === session?.selected);
  const canSend = !client.demo || role === "Sol";
  const showLink = !!account && (!client.demo || role !== "Sol");
  async function execute(
    task: () => Promise<Account>,
    focus: "first" | "current" | "sign",
    newRole?: Role,
  ) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    if (newRole) setSession(null);
    try {
      const result = await task();
      if (!newRole && result.wallet !== account?.wallet) throw new Error("NO_SESSION");
      const first = result.payments[0]?.id ?? null;
      setSession({
        role: newRole ?? role ?? "Sol",
        account: result,
        selected: focus === "first" ? first : (session?.selected ?? null),
      });
    } catch (e) {
      const problem = e instanceof Error ? problems.get(e.message) : undefined;
      if (problem === "session") setSession(null);
      else if (focus === "sign") {
        // A lost submit response can leave a stale "ready" button. Read once, never resend.
        const updated = await client.refresh().catch(() => null);
        setSession(
          session && updated?.wallet === session.account.wallet
            ? { ...session, account: updated }
            : null,
        );
      }
      setError(problem ?? "unavailable");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const run: Run = (task, focus = "current") => {
    void execute(task, focus);
  };
  const connect = (name: Role) => {
    void execute(() => client.connect(name), "first", name);
  };
  function select(id: string | null) {
    if (session) {
      setSession({ ...session, selected: id });
      setError(null);
    }
  }
  return (
    <div className="payments">
      <Header>
        {import.meta.env.VITE_TW_LOCAL === "yes" && client.demo && (
          <a href="/escrow">Trustless Work V2</a>
        )}
        <span className="pill pill-gold">{client.demo ? t.demo : t.network}</span>
      </Header>
      <main className="wrap">
        <div className="pay-heading">
          <div>
            <h1>{t.title}</h1>
            <p>{client.demo ? t.intro : t.live}</p>
          </div>
          {client.demo && role && (
            <fieldset disabled={busy}>
              <Profiles role={role} connect={connect} />
            </fieldset>
          )}
        </div>
        {error && <p role="alert">{t.errors[error]}</p>}
        <fieldset disabled={busy} aria-busy={busy}>
          {session && account ? (
            <div className="pay-grid">
              <section className="pay-main sheet" key={account.wallet}>
                {canSend && selected && (
                  <button
                    className="link-button pay-back"
                    onClick={() => {
                      select(null);
                    }}
                  >
                    + {t.send}
                  </button>
                )}
                {selected ? (
                  <Receipt key={selected.id} account={account} payment={selected} run={run} />
                ) : canSend ? (
                  <Compose run={run} />
                ) : account.xId ? (
                  <div className="pay-idle">
                    <Mascot curious />
                    <h2>{t.receive}</h2>
                    <p>{t.empty}</p>
                  </div>
                ) : (
                  <Receive account={account} run={run} role={session.role} />
                )}
              </section>
              <aside>
                <div className="pay-wallet">
                  <div>
                    <strong>
                      {client.demo ? session.role : t.yourWallet} · {t.balance}
                    </strong>
                    <b className="display">
                      {account.balance === null ? "—" : xlm(account.balance)}
                    </b>
                    <code title={account.wallet}>{short(account.wallet)}</code>
                  </div>
                  <Mascot curious />
                </div>
                <div className="pay-activity">
                  <div className="pay-row">
                    <h2>{t.history}</h2>
                    <button
                      className="link-button"
                      onClick={() => {
                        run(() => client.refresh(), selected ? "current" : "first");
                      }}
                    >
                      {t.refresh}
                    </button>
                  </div>
                  {account.payments.length === 0 && <p className="pay-note">{t.empty}</p>}
                  <ol>
                    {account.payments.map((p) => (
                      <li key={p.id}>
                        <button
                          aria-pressed={p.id === selected?.id}
                          onClick={() => {
                            select(p.id);
                          }}
                        >
                          <span>
                            <strong>
                              {p.source === account.wallet
                                ? "@" + p.handle
                                : t.from + " " + short(p.source)}
                            </strong>
                            <small>
                              {t.status[p.status]} · {p.id.slice(0, 6)}
                            </small>
                          </span>
                          <strong>{xlm(p.amount)}</strong>
                        </button>
                      </li>
                    ))}
                  </ol>
                </div>
                {showLink && (canSend || account.xId) && (
                  <div className="pay-binding">
                    <Receive key={account.wallet} account={account} run={run} role={session.role} />
                  </div>
                )}
              </aside>
            </div>
          ) : (
            <section className="pay-welcome">
              <div className="pay-illustration" aria-hidden="true">
                <Mascot curious />
                <span>@</span>
                <span>✦</span>
              </div>
              <div className="pay-stack">
                {client.demo ? (
                  <>
                    <h2>{t.choose}</h2>
                    <p>{t.switchHint}</p>
                    <Profiles role={role} connect={connect} />
                  </>
                ) : (
                  <button
                    className="button"
                    onClick={() => {
                      connect("Sol");
                    }}
                  >
                    <Icon name="wallet" />
                    {t.connect}
                  </button>
                )}
              </div>
            </section>
          )}
        </fieldset>
        <div className="pay-busy" role="status">
          {busy ? t.busy : ""}
        </div>
      </main>
    </div>
  );
}
