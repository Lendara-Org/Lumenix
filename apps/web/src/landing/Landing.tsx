import { useState } from "react";
import { BOT_HANDLE } from "../bot.ts";
import { Link } from "../router.tsx";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";
import { Footer, GITHUB_URL, Header } from "../ui/Shell.tsx";
import { HeroStory } from "./HeroStory.tsx";
import { Playground } from "./Playground.tsx";

const SAMPLE_TX =
  "https://stellar.expert/explorer/testnet/tx/5cd5530f59aa575d41a1324f9162c46b84413868b12f21c29be9ae44234c2d5e";

const QUESTIONS = [
  [
    "Can the bot take my money?",
    "No. It can’t withdraw or choose where tokens go. It can only ask your vault to swap, and the vault refuses anything outside your rules.",
  ],
  [
    "What are XLM and AQUA?",
    "Two tokens on Stellar, a network for moving money. XLM is the network’s own token, and AQUA belongs to Aquarius, the exchange where Peep swaps.",
  ],
  [
    "Is this real money?",
    "Not yet. This is an early preview on a test network, where tokens are free and worth nothing. It is not audited.",
  ],
  ["Who can see my posts?", "Anyone on X. Your command is a public post."],
  [
    "Can I use it today?",
    "You can create your vault, set your rules and move test tokens. Posting from X comes next.",
  ],
] as const;

export function Landing() {
  return (
    <>
      <Header
        wide={
          <nav className="header-nav" aria-label="Main">
            <a href="#how-it-works">How it works</a>
            <a href="#limits">Limits</a>
            <a href={GITHUB_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
          </nav>
        }
      >
        <Link href="/app" className="button">
          Open dashboard
        </Link>
      </Header>
      <main>
        <section className="hero">
          <div className="wrap hero-grid">
            <div className="hero-copy">
              <p className="hero-lead">A trading bot you control from X</p>
              <h1>
                <span>Post it.</span> <span>Swap it.</span>
              </h1>
              <p className="large">
                Write a post to swap Stellar tokens. Your money stays in your own vault, and the bot
                only does what your rules allow.
              </p>
              <div className="actions">
                <a href="#limits" className="button">
                  Try a sample post
                </a>
                <a href={SAMPLE_TX} target="_blank" rel="noreferrer" className="button light">
                  See a real test swap <Icon name="out" />
                </a>
              </div>
              <p>Early preview: test tokens only. X bot coming soon. Not audited.</p>
            </div>
            <HeroStory />
          </div>
        </section>

        <section id="how-it-works" className="band">
          <div className="wrap">
            <h2>How it works</h2>
            <p className="large">Set it up once. After that, you only post.</p>
            <ol className="steps">
              <li className="step rise">
                <Mascot className="peek-top" />
                <StepTitle number={1} title="Set your rules">
                  Deposit into your own vault and choose how much the bot may swap.
                </StepTitle>
                <div className="chips">
                  <span>Max 3 XLM</span>
                  <span>Budget 5 XLM</span>
                  <span>Ends in 7 days</span>
                </div>
              </li>
              <li className="step rise">
                <StepTitle number={2} title="Post a command">
                  Mention @{BOT_HANDLE} on X, from anywhere.
                </StepTitle>
                <div className="mini-post">
                  <span className="caret">@{BOT_HANDLE} swap 2 XLM to AQUA</span>
                  <span className="mini-button">Post</span>
                </div>
              </li>
              <li className="step rise">
                <StepTitle number={3} title="Your vault checks">
                  If your post breaks a rule, nothing moves.
                </StepTitle>
                <ul className="ticks">
                  {["Amount", "Budget", "Price"].map((rule) => (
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
                <StepTitle number={4} title="Get your tokens">
                  They go straight to your wallet. Peep replies with the result.
                </StepTitle>
                <div className="mini-post reply">
                  <span>
                    Sold 2 XLM <Icon name="arrow" /> Got 905 AQUA
                  </span>
                  <span className="pill pill-gold">Swapped</span>
                </div>
              </li>
            </ol>
          </div>
        </section>

        <section id="limits" className="band limits">
          <div className="wrap narrow">
            <h2>Try your limit</h2>
            <p className="large">Edit the post or move the sliders. Nothing real moves here.</p>
            <Playground />
            <p>
              Your vault also checks your total budget, a minimum price and an end date. The rules
              live in a contract on Stellar, so the bot can’t skip them.
            </p>
          </div>
        </section>

        <Ownership />

        <section className="band">
          <div className="wrap questions">
            <h2>Quick questions</h2>
            <div>
              {QUESTIONS.map(([question, answer], index) => (
                <details key={question} name="questions" open={index === 0}>
                  <summary>{question}</summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        <section className="closing">
          <div className="wrap">
            <Mascot curious />
            <h2>Meet your vault</h2>
            <p className="large">Five short steps, with free test tokens.</p>
            <Link href="/app" className="button">
              Open dashboard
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
  const [on, setOn] = useState(true);
  return (
    <section className="band ownership">
      <div className="wrap">
        <h2>Your money stays yours</h2>
        <p className="large">Peep never holds it. Turn the bot off below and see what changes.</p>
        <ol className={`flow ${on ? "on" : "off"}`}>
          <li>
            <strong>Your vault</strong>
            <span>Holds the XLM you deposit</span>
          </li>
          <li>
            <strong>Aquarius</strong>
            <span>{on ? "Swaps XLM for AQUA" : "No swaps while Peep is off"}</span>
          </li>
          <li>
            <strong>Your wallet</strong>
            <span>{on ? "Receives every AQUA" : "Take your XLM back any time"}</span>
          </li>
        </ol>
        <div className="promises">
          <div className="sheet promise">
            <Mascot mood={on ? "awake" : "asleep"} />
            <div>
              <h3>Turn off Peep any time</h3>
              <p role="status">
                {on
                  ? "Peep can swap, inside your rules."
                  : "Peep is off. Your money has not moved."}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label="Peep in this example"
              className="switch"
              onClick={() => {
                setOn(!on);
              }}
            />
          </div>
          <div className="sheet promise">
            <div>
              <h3>Only you can withdraw</h3>
              <p>Every deposit, withdrawal and rule needs your signature, never the bot’s.</p>
            </div>
            <span className="pill pill-coral">Bot blocked</span>
          </div>
        </div>
      </div>
    </section>
  );
}
