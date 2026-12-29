import "./peeps.css";
import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/language.tsx";
import { PeepCard } from "./PeepCard.tsx";
import { PeepQuiz } from "./PeepQuiz.tsx";
import { PEEP_IDS } from "./peeps.ts";

/** The five Peeps. Finding yours is optional and needs no wallet or account. */
export function PeepSection() {
  const t = useLanguage().t.peeps;
  const [asking, setAsking] = useState(false);
  const section = useRef<HTMLElement>(null);

  // A shared link arrives before React has drawn the section, so the browser cannot jump to it.
  useEffect(() => {
    if (window.location.hash === "#peeps") section.current?.scrollIntoView({ behavior: "instant" });
  }, []);

  return (
    <section ref={section} id="peeps" className="band peeps">
      <div className="wrap">
        <h2>{t.title}</h2>
        <p className="large">{t.intro}</p>
        <button
          type="button"
          className="button"
          onClick={() => {
            setAsking(true);
          }}
        >
          {t.start}
        </button>
        <div className="peep-deck">
          {PEEP_IDS.map((id) => (
            <PeepCard key={id} id={id} />
          ))}
        </div>
        <p className="peep-note">{t.hint}</p>
      </div>
      {asking && (
        <PeepQuiz
          onClose={() => {
            setAsking(false);
          }}
        />
      )}
    </section>
  );
}
