import { useLanguage } from "../i18n/language.tsx";
import { useState } from "react";
import { BOT_HANDLE } from "../bot.ts";
import { Link } from "../router.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";
import { Footer, GITHUB_URL, Header } from "../ui/Shell.tsx";
import { HeroStory } from "./HeroStory.tsx";
import { PeepSection } from "../peeps/PeepSection.tsx";
import { Playground } from "./Playground.tsx";

const SAMPLE_TX =
  "https://stellar.expert/explorer/testnet/tx/5cd5530f59aa575d41a1324f9162c46b84413868b12f21c29be9ae44234c2d5e";

export function Landing() {
  const { t } = useLanguage();
  const { hero, steps } = t;

  return (
    <>
      <Header
        wide={
          <nav className="header-nav" aria-label={t.shell.main}>
            <a href="#how-it-works">{t.shell.howItWorks}</a>
            <a href="#limits">{t.shell.limits}</a>
            <a href="#peeps">{t.shell.yourPeep}</a>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </nav>
        }
      >
        <Link href="/app" className="button">
          {t.shell.openDashboard}
        </Link>
      </Header>
      <main>
        <section className="hero">
          <div className="wrap hero-grid">
            <div className="hero-copy">
              <p className="hero-lead">{hero.lead}</p>
              <h1>
                {hero.title.map((line) => (
                  <span key={line}>{line} </span>
                ))}
              </h1>
              <p className="large">{hero.body}</p>
              <div className="hero-start">
                <Link href="/app" className="button">
                  {hero.setup}
                </Link>
                <p className="hero-computer">{hero.computer}</p>
              </div>
              <div className="actions hero-more">
                <a href="#limits" className="button light">
                  {hero.practice}
                </a>
                <a href={SAMPLE_TX} target="_blank" rel="noreferrer" className="hero-proof">
                  {hero.proof} <Icon name="out" />
                </a>
              </div>
              <p className="hero-status">{hero.status}</p>
            </div>
            <HeroStory />
          </div>
        </section>

        <section id="how-it-works" className="band">
          <div className="wrap">
            <h2>{steps.title}</h2>
            <p className="large">{steps.intro}</p>
            <ol className="steps">
              <li className="step rise">
                <Mascot className="peek-top" />
                <StepTitle number={1} title={steps.rules.title}>
                  {steps.rules.body}
                </StepTitle>
                <div className="chips">
                  {steps.rules.chips.map((chip) => (
                    <span key={chip}>{chip}</span>
                  ))}
                </div>
              </li>
              <li className="step rise">
                <StepTitle number={2} title={steps.post.title}>
                  {steps.post.body(BOT_HANDLE)}
                </StepTitle>
                <div className="mini-post">
                  <span className="caret">@{BOT_HANDLE} swap 2 XLM to AQUA</span>
                  <span className="mini-button">{steps.post.button}</span>
                </div>
                <div className="mini-post">
                  <span>@{BOT_HANDLE} send 2 USDC to @friend</span>
                </div>
              </li>
              <li className="step rise">
                <StepTitle number={3} title={steps.check.title}>
                  {steps.check.body}
                </StepTitle>
                <ul className="ticks">
                  {steps.check.ticks.map((rule) => (
                    <li key={rule}>
                      <span className="tick">
                        <Icon name="check" />
                      </span>
                      {rule}
                    </li>
                  ))}
                </ul>
              </li>
              <li className="step rise">
                <Mascot mood="happy" className="peek-bottom mascot-hop" />
                <StepTitle number={4} title={steps.receive.title}>
                  {steps.receive.body}
                </StepTitle>
                <div className="mini-post reply">
                  <span>
                    {steps.receive.sold} <Icon name="arrow" /> {steps.receive.got}
                  </span>
                  <span className="pill pill-gold">{t.story.swapped}</span>
                </div>
                <div className="mini-post reply">
                  <span>
                    2 USDC <Icon name="arrow" /> @friend
                  </span>
                  <span className="pill pill-gold">{steps.receive.paid}</span>
                </div>
              </li>
            </ol>
          </div>
        </section>

        <section id="limits" className="band limits">
          <div className="wrap narrow">
            <h2>{t.practice.title}</h2>
            <p className="large">{t.practice.intro}</p>
            <Playground />
            <p>{t.practice.outro}</p>
          </div>
        </section>

        <PeepSection />

        <Ownership />

        <section className="band">
          <div className="wrap questions">
            <h2>{t.questions.title}</h2>
            <div>
              {t.questions.list.map(({ q, a }, index) => (
                <details key={index} name="questions" open={index === 0}>
                  <summary>{q}</summary>
                  <p>{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="closing">
          <div className="wrap">
            <Mascot curious />
            <h2>{t.closing.title}</h2>
            <p className="large">{t.closing.body}</p>
            <Link href="/app" className="button">
              {hero.setup}
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}

function StepTitle({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="step-title">
      <span className="display" aria-hidden="true">
        {number}
      </span>
      <div>
        <h3>{title}</h3>
        <p>{children}</p>
      </div>
    </div>
  );
}

/** Shows where the money is, with Peep on and off. */
function Ownership() {
  const t = useLanguage().t.ownership;

  const [on, setOn] = useState(true);
  return (
    <section className="band ownership">
      <div className="wrap">
        <h2>{t.title}</h2>
        <p className="large">{t.intro}</p>
        <ol className={`flow ${on ? "on" : "off"}`}>
          <li>
            <strong>{t.vault}</strong>
            <span>{t.vaultBody}</span>
          </li>
          <li>
            <strong>Aquarius</strong>
            <span>{on ? t.exchangeOn : t.exchangeOff}</span>
          </li>
          <li>
            <strong>{t.wallet}</strong>
            <span>{on ? t.walletOn : t.walletOff}</span>
          </li>
        </ol>
        <div className="promises">
          <div className="sheet promise">
            <Mascot mood={on ? "awake" : "asleep"} />
            <div>
              <h3>{t.turnOff}</h3>
              <p role="status">{on ? t.on : t.off}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={t.toggle}
              className="switch"
              onClick={() => {
                setOn(!on);
              }}
            />
          </div>
          <div className="sheet promise">
            <div>
              <h3>{t.onlyYou}</h3>
              <p>{t.onlyYouBody}</p>
            </div>
            <span className="pill pill-coral">{t.botBlocked}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
