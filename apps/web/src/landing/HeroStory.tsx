import { useLanguage } from "../i18n/language.tsx";
import { useEffect, useState } from "react";
import { BOT_HANDLE } from "../bot.ts";
import { Icon } from "../ui/Icon.tsx";
import { Mascot } from "../ui/Mascot.tsx";

const SCENES = [
  { amount: "2", passes: true },
  { amount: "8", passes: false },
] as const;

const PHASES = [
  { name: "posting", ms: 2_200 },
  { name: "checking", ms: 2_100 },
  { name: "done", ms: 4_200 },
] as const;

/** The whole product in one loop: a post, the check, and what came of it. */
export function HeroStory() {
  const {
    t: { story },
  } = useLanguage();

  // Starts at the end of the first scene, so the still page already tells it.
  const [beat, setBeat] = useState(2);
  const [playing, setPlaying] = useState(
    () =>
      typeof window !== "undefined" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const phase = PHASES[beat % PHASES.length] ?? PHASES[0];
  const sceneIndex = Math.floor(beat / PHASES.length) % SCENES.length;
  const { amount, passes } = SCENES[sceneIndex] ?? SCENES[0];
  const done = phase.name === "done";

  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      setBeat((current) => (current + 1) % (PHASES.length * SCENES.length));
    }, phase.ms);
    return () => {
      clearTimeout(timer);
    };
  }, [playing, phase]);

  const mood = !done ? "awake" : passes ? "happy" : "blocked";
  return (
    <div className="story">
      <svg className="story-blob" viewBox="0 0 560 560" aria-hidden="true">
        <path d="M462 124C514 178 538 256 520 328C502 400 442 465 368 498C294 531 206 534 136 498C66 462 14 386 10 306C6 226 52 142 119 90C186 38 274 18 346 42C418 66 410 70 462 124Z" />
      </svg>
      <div className="story-stack">
        <Mascot mood={mood} curious className={`story-mascot mascot-${phase.name}`} />
        <span className="sticker sticker-top">{story.youSet}</span>

        <div className="sheet story-card" data-phase={phase.name}>
          <div className="story-post">
            <span className="avatar">{story.you}</span>
            <div>
              <strong>{story.youPost}</strong>
              <p key={beat < 3 ? "swap" : "blocked"} className="typed">
                @{BOT_HANDLE} swap {amount} XLM to AQUA
              </p>
            </div>
          </div>

          <ul className="story-checks" aria-label={story.rules}>
            <Check state={passes ? "passed" : "failed"}>{story.max}</Check>
            <Check state={passes ? "passed" : "skipped"}>{story.budget}</Check>
            <Check state={passes ? "passed" : "skipped"}>{story.price}</Check>
          </ul>

          <div>
            <p className="story-wait" aria-hidden="true">
              {story.checking}
            </p>
            <div className="story-result">
              <div className="story-reply">
                <strong>{story.replies}</strong>
                <span className={`pill ${passes ? "pill-gold" : "pill-coral"}`}>
                  {passes ? story.swapped : story.blocked}
                </span>
              </div>
              {passes ? (
                <dl className="story-amounts">
                  <div>
                    <dt>{story.sold}</dt>
                    <dd>2 XLM</dd>
                  </div>
                  <div>
                    <dt>{story.got}</dt>
                    <dd>905 AQUA</dd>
                  </div>
                </dl>
              ) : (
                <p className="story-stop">{story.nothingMoved}</p>
              )}
              <p>{passes ? story.delivered : story.overLimit}</p>
            </div>
          </div>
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

/** The first rule that fails ends the check, so the ones after it are skipped. */
function Check({ state, children }: { state: "passed" | "failed" | "skipped"; children: string }) {
  return (
    <li className={state}>
      <span className="tick">
        {state !== "skipped" && <Icon name={state === "failed" ? "cross" : "check"} />}
      </span>
      {children}
    </li>
  );
}
