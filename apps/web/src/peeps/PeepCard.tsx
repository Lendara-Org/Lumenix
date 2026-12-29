import { useState, type CSSProperties } from "react";
import { useLanguage } from "../i18n/language.tsx";
import { artUrl, faceUrl, PEEPS, SITE, type PeepId } from "./peeps.ts";

/** A collectible card: the Peep on the front, its passport on the back. */
export function PeepCard({ id }: { id: PeepId }) {
  const t = useLanguage().t.peeps;
  const card = t.cards[id];
  const { name, sky, partner } = PEEPS[id];
  const [flipped, setFlipped] = useState(false);
  const colors = { "--sky-1": sky[0], "--sky-2": sky[1], "--sky-3": sky[2] } as CSSProperties;

  return (
    <div className={flipped ? "peep-card flipped" : "peep-card"} style={colors}>
      <div className="peep-flip">
        <div className="peep-face peep-front" aria-hidden={flipped}>
          <span className="display peep-word">Peep</span>
          <h3 className="display">{name}</h3>
          <p>{card.phrase}</p>
          <img src={artUrl(id)} alt="" width="600" height="520" loading="lazy" />
          <ul>
            {card.traits.map((trait) => (
              <li key={trait}>{trait}</li>
            ))}
          </ul>
        </div>
        <div className="peep-face peep-back" aria-hidden={!flipped}>
          <header>
            <div>
              <span>{t.passport}</span>
              <strong className="display">{name}</strong>
            </div>
            <img src={faceUrl(id)} alt="" width="240" height="240" loading="lazy" />
          </header>
          <p className="display peep-quote">{card.phrase}</p>
          <dl>
            <div>
              <dt>{t.superpower}</dt>
              <dd>{card.superpower}</dd>
            </div>
            <div>
              <dt>{t.blindSpot}</dt>
              <dd>{card.blindSpot}</dd>
            </div>
            <div className="wide">
              <dt>{t.comesFrom}</dt>
              <dd>{card.origin}</dd>
            </div>
            <div className="wide peep-partner">
              <dt>{t.teamsWith}</dt>
              <dd className="display">{PEEPS[partner].name}</dd>
              <img src={faceUrl(partner)} alt="" width="240" height="240" loading="lazy" />
            </div>
          </dl>
          <small>{SITE}</small>
        </div>
      </div>
      <button
        type="button"
        aria-pressed={flipped}
        aria-label={t.flip(name)}
        onClick={() => {
          setFlipped(!flipped);
        }}
      />
    </div>
  );
}
