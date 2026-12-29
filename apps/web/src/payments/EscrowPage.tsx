import { useState } from "react";
import { z } from "zod";
import {
  escrowConsent,
  formatAmount,
  parseAmount,
  type Trial,
  type EscrowStep,
} from "@peep/shared";
import { useLanguage } from "../i18n/language.tsx";
import { Header } from "../ui/Shell.tsx";
import { Mascot } from "../ui/Mascot.tsx";
import { client, type Role } from "./client.ts";
import { demoWallet } from "./demoWallet.ts";
import "./payments.css";
import "./escrow.css";

const units = z.string().regex(/^\d+$/);
const address = z.string().regex(/^G[A-Z2-7]{55}$/);
const id = z.string().regex(/^[a-f0-9]{64}$/);
const state = z.object({
  next: z.enum(["create", "fund", "accept", "assign", "approve", "claim", "release", "reset"]),
  revision: id,
  contract: z.string().regex(/^C[A-Z2-7]{55}$/),
  amount: units,
  source: address,
  verifier: address,
  verifierVersion: z.int(),
  receiver: address.nullable(),
  version: z.int().nullable(),
  expires: z.int(),
  invite: id.nullable(),
  report: z
    .object({
      sender: units,
      held: units,
      fee: units,
      net: units,
      asset: z.string(),
      receiver: address.nullable(),
      milestones: z.int(),
      approved: z.int(),
      released: z.boolean(),
      blocked: z.array(z.int()),
      time: z.int(),
    })
    .nullable(),
});
type View = z.infer<typeof state>;
const actor: Record<EscrowStep, Role> = {
  create: "Sol",
  fund: "Sol",
  accept: "Nico",
  assign: "Sol",
  approve: "Luna",
  claim: "Nico",
  release: "Luna",
  reset: "Sol",
  expire: "Sol",
};
const tokens = (value: string) => formatAmount(BigInt(value), 7) + " AAA";
async function send(body: object) {
  if (!client.demo || location.hostname !== "127.0.0.1") throw new Error("LOCAL");
  const res = await fetch("/api/local-escrow", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(16000),
  });
  if (!res.ok) throw new Error("ESCROW");
  return state.parse(await res.json());
}

function Ledger({ trial: v }: { trial: Trial }) {
  const {
    language,
    t: { escrow: t },
  } = useLanguage();
  const r = v.report;
  return (
    <aside>
      <div className="pay-wallet">
        <div>
          <strong>{t.ledger}</strong>
          <b className="display" data-testid="held">
            {tokens(r?.held ?? "0")}
          </b>
        </div>
        <Mascot curious={!r?.released} />
      </div>
      <div className="pay-binding pay-main">
        <h2>Trustless Work · Multi Release V2</h2>
        <dl>
          {[
            [t.balance, r?.sender ?? "200000000"],
            [t.paid, r?.net ?? "0"],
            [t.fee, r?.fee ?? "0"],
          ].map(([name, value]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{tokens(value ?? "0")}</dd>
            </div>
          ))}
        </dl>
        <details>
          <summary>{t.review}</summary>
          <div className="pay-stack">
            <small>
              {t.contract}
              <br />
              <code>{v.contract}</code>
            </small>
            {r && (
              <>
                <small>
                  {t.asset}
                  <br />
                  <code>{r.asset}</code>
                </small>
                <small>
                  {t.milestones} · {r.milestones} / {t.approvals} · {r.approved}
                </small>
              </>
            )}
            <small>
              {t.test} · {new Date(v.expires * 1000).toLocaleString(language)}
            </small>
            <small>
              {t.sender}
              <br />
              <code>{v.source}</code>
            </small>
            <small>
              {t.verifier}
              <br />
              <code>{v.verifier}</code>
            </small>
          </div>
        </details>
      </div>
    </aside>
  );
}

export default function EscrowPage() {
  const {
    t: { escrow: t, payments: p },
  } = useLanguage();
  const [session, setSession] = useState<{ role: Role; wallet: string; view: View } | null>(null);
  const [ref, setRef] = useState<string | null>(() => location.hash.slice(1) || null);
  const [decimal, setDecimal] = useState("2"),
    [handle, setHandle] = useState("@nico_demo");
  const [busy, setBusy] = useState(false),
    [copied, setCopied] = useState(false);
  const [error, setError] = useState<"invalid" | "error" | "other" | null>(null);
  const v = session?.view,
    role = session?.role;
  const blocked = v?.next === "reset" && !v.report?.released;
  const link = v?.invite ? location.origin + "/escrow#" + v.invite : null;

  function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setCopied(false);
    void task()
      .catch(() => {
        setError("error");
      })
      .finally(() => {
        setBusy(false);
      });
  }
  function connect(profile: Role) {
    run(async () => {
      const invite = profile === "Nico" ? (v?.invite ?? ref) : null;
      const local = await demoWallet(profile);
      const expected =
        profile === "Nico" ? v?.receiver : profile === "Sol" ? v?.source : v?.verifier;
      if (expected && expected !== local.address) {
        setError("other");
        return;
      }
      // A private link may be opened in a separate browser on this machine.
      const { wallet } = await client.connect(profile, profile !== "Nico");
      const view = await send({ op: "read", invite });
      history.replaceState(null, "", "/escrow");
      setRef(invite);
      setSession({ role: profile, wallet, view });
    });
  }
  function act(op: EscrowStep) {
    if (!v || !role || actor[op] !== role) return;
    run(async () => {
      let amount = v.amount;
      if (op === "create") {
        try {
          amount = String(parseAmount(decimal.trim().replace(",", "."), 7));
          if (
            BigInt(amount) > 200000000n ||
            handle.trim().toLowerCase().replace(/^@/, "") !== "nico_demo"
          )
            throw new Error("INVALID");
        } catch {
          setError("invalid");
          return;
        }
      }
      const wallet = await demoWallet(role);
      const invite = op === "accept" ? ref : null;
      if (op === "accept") {
        const current = await client.refresh();
        const bound = current.xId ? current : await client.link();
        if (!invite || bound.xId !== "202" || bound.wallet !== wallet.address)
          throw new Error("IDENTITY");
      }
      const signature = await wallet.signMessage(
        escrowConsent(location.origin, wallet.address, v, op, amount, invite),
      );
      const view = await send({ op, signature, amount, invite });
      setRef(null);
      setSession({ role, wallet: wallet.address, view });
    });
  }
  return (
    <div className="payments tw">
      <Header>
        <span className="pill pill-gold">{p.demo}</span>
      </Header>
      <main className="wrap">
        <div className="pay-heading">
          <div>
            <h1>{t.title}</h1>
            <p>{t.intro}</p>
          </div>
          <a href="/payments">{p.title} ↗</a>
        </div>
        {error && (
          <div role="alert">
            {t[error]}{" "}
            {error === "error" && (
              <button
                className="link-button"
                disabled={busy}
                onClick={() => {
                  connect("Sol");
                }}
              >
                {t.restart}
              </button>
            )}
          </div>
        )}
        <fieldset disabled={busy} aria-busy={busy}>
          {!v || !role ? (
            <section className="pay-welcome">
              <div className="pay-illustration">
                <Mascot curious />
                <span>@</span>
                <span>↗</span>
              </div>
              <div className="pay-stack">
                <strong>Trustless Work · Multi Release V2</strong>
                <h2>{t.begin}</h2>
                <p>{t.body}</p>
                <button
                  className="button"
                  data-step="start"
                  onClick={() => {
                    connect(ref ? "Nico" : "Sol");
                  }}
                >
                  {ref ? t.resume : t.start}
                </button>
              </div>
            </section>
          ) : (
            <div className="pay-grid">
              <section className="pay-main sheet pay-stack" data-phase={v.next}>
                <div className="pay-row">
                  <strong>
                    <span className={"pay-avatar pay-" + role}>{role[0]}</span>
                    {role === "Sol" ? t.sender : role === "Luna" ? t.verifier : t.recipient}
                  </strong>
                  <button
                    className="link-button"
                    onClick={() => {
                      connect(role);
                    }}
                  >
                    {busy ? p.busy : p.refresh}
                  </button>
                </div>
                <h2 aria-live="polite">{blocked ? t.blocked : t.titles[v.next]}</h2>
                {v.next === "create" ? (
                  <>
                    <label>
                      {t.handle}
                      <input
                        value={handle}
                        onChange={(e) => {
                          setHandle(e.target.value);
                        }}
                        maxLength={16}
                        spellCheck={false}
                      />
                    </label>
                    <label>
                      {t.amount}
                      <span className="pay-amount">
                        <input
                          inputMode="decimal"
                          value={decimal}
                          maxLength={20}
                          onChange={(e) => {
                            setDecimal(e.target.value);
                          }}
                        />
                        <b>AAA</b>
                      </span>
                    </label>
                  </>
                ) : (
                  <div className="pay-recipient">
                    <div>
                      <strong>@nico_demo</strong>
                      <small>X ID · 202</small>
                    </div>
                    <b>{tokens(v.amount)}</b>
                  </div>
                )}
                <p
                  className={
                    blocked ? "tw-warning" : v.report?.released ? "pay-success" : "pay-note"
                  }
                >
                  {blocked ? t.reason : t.details[v.next]}
                </p>
                {v.next === "accept" && role === "Nico" && (
                  <div>
                    <small>{t.wallet}</small>
                    <code>{session.wallet}</code>
                  </div>
                )}
                {v.receiver && (
                  <div>
                    <small>
                      {t.wallet} · v{v.version}
                    </small>
                    <code>{v.receiver}</code>
                  </div>
                )}
                {link && (
                  <div className="pay-share pay-stack">
                    <small>{t.share}</small>
                    <button
                      className="button outline"
                      onClick={() => {
                        run(async () => {
                          await navigator.clipboard.writeText(link);
                          setCopied(true);
                        });
                      }}
                    >
                      {copied ? t.copied : t.copy}
                    </button>
                  </div>
                )}
                {v.next === "reset" && <small>{t.resetNote}</small>}
                {role === actor[v.next] ? (
                  <button
                    className="button"
                    data-step={v.next}
                    onClick={() => {
                      act(v.next);
                    }}
                  >
                    {t.actions[v.next]}
                  </button>
                ) : (
                  <button
                    className="button"
                    data-step="switch"
                    onClick={() => {
                      connect(actor[v.next]);
                    }}
                  >
                    {t.switch} {actor[v.next]} →
                  </button>
                )}
                {role === "Sol" && ["accept", "approve", "claim", "release"].includes(v.next) && (
                  <button
                    className="button outline"
                    data-step="expire"
                    onClick={() => {
                      act("expire");
                    }}
                  >
                    {t.actions.expire}
                  </button>
                )}
                {role === "Luna" && ["claim", "release"].includes(v.next) && (
                  <button
                    className="link-button"
                    onClick={() => {
                      connect("Sol");
                    }}
                  >
                    {t.recovery}
                  </button>
                )}
                <small>{t.signed}</small>
              </section>
              <Ledger trial={v} />
            </div>
          )}
        </fieldset>
      </main>
    </div>
  );
}
