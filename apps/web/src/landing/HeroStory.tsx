import { useLanguage } from "../i18n/language.tsx";
import { useEffect, useState } from "react";
import { BOT_HANDLE } from "../bot.ts";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";

// A swap and a payment take turns on the same card, then an order is refused.
const PHASES = [
  { name: "posting", order: "swap", ms: 2_200 },
  { name: "checking", order: "swap", ms: 2_100 },
  { name: "done", order: "swap", ms: 2_600 },
  { name: "posting", order: "send", ms: 2_200 },
  { name: "checking", order: "send", ms: 2_100 },
  { name: "done", order: "send", ms: 2_600 },
  { name: "blocked", order: "send", ms: 4_800 },
] as const;

/** The whole product in one loop: a swap, a payment, and an order that is refused. */
export function HeroStory() {
  const {
    t: { story },
  } = useLanguage();

  // Starts on the last beat, so the still page already tells the whole story.
  const [beat, setBeat] = useState(PHASES.length - 1);
  const [playing, setPlaying] = useState(
    () =>
      typeof window !== "undefined" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const phase = PHASES[beat] ?? PHASES[0];

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      setBeat((current) => (current + 1) % PHASES.length);
    }, phase.ms);
    return () => {
      clearTimeout(timer);
    };
  }, [playing, phase]);

  const mood = phase.name === "done" ? "happy" : "awake";
  const send = phase.order === "send";
  const checks = send ? [story.approved, story.max] : [story.max, story.budget, story.price];
  return (
    <div className="story" data-phase={phase.name} data-paused={!playing || undefined}>
      <svg className="story-blob" viewBox="0 0 560 560" aria-hidden="true">
        <path d="M462 124C514 178 538 256 520 328C502 400 442 465 368 498C294 531 206 534 136 498C66 462 14 386 10 306C6 226 52 142 119 90C186 38 274 18 346 42C418 66 410 70 462 124Z" />
      </svg>
      <div className="story-stack">
        <Mascot mood={mood} curious className={`story-mascot mascot-${phase.name}`} />
        <span className="sticker sticker-top">{story.youSet}</span>

        <div className="sheet story-card">
          <strong>{story.receipt}</strong>
          <div className="story-post">
            <span className="avatar">{story.you}</span>
            <div>
              <strong>{story.youPost}</strong>
              <p className="typed">
                @{BOT_HANDLE} {send ? "send 2 XLM to @friend" : "swap 2 XLM to AQUA"}
              </p>
            </div>
          </div>

          <div className="story-answer">
            <p className="story-wait" aria-hidden="true">
              {story.checking}
            </p>
            <div className="story-result">
              <div className="story-reply">
                <strong>{story.replies}</strong>
                <span className="pill pill-gold">{send ? story.sent : story.swapped}</span>
              </div>
              <dl className="story-amounts">
                <div>
                  <dt>{send ? story.youSent : story.sold}</dt>
                  <dd>2 XLM</dd>
                </div>
                <div>
                  <dt>{send ? story.to : story.got}</dt>
                  <dd>{send ? "@friend" : "905 AQUA"}</dd>
                </div>
              </dl>
            </div>
          </div>

          <ul className="story-checks" aria-label={story.rules}>
            {checks.map((rule) => (
              <li key={rule}>
                <Icon name="check" />
                {rule}
              </li>
            ))}
          </ul>
          <p className="story-delivered">{send ? story.deliveredSend : story.delivered}</p>
        </div>

        <div className="sheet story-blocked">
          <div>
            <span className="pill pill-coral">{story.blocked}</span>
            <p>
              <strong>swap 8 XLM to AQUA</strong>
              <br />
              {story.overLimit} {story.nothingMoved}.
            </p>
          </div>
          <Mascot mood="blocked" />
        </div>

        <div className="story-foot">
          <span className="sticker sticker-bottom">{story.cantWithdraw}</span>
          <button
            type="button"
            className="round-button"
            aria-label={playing ? story.pause : story.play}
            onClick={() => {
              setPlaying(!playing);
            }}
          >
            <Icon name={playing ? "pause" : "play"} />
          </button>
        </div>
      </div>
    </div>
  );
}
