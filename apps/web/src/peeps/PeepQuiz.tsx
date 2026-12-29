import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/language.tsx";
import { PeepCard } from "./PeepCard.tsx";
import { PEEP_IDS, PEEPS, SITE, winner, type PeepId } from "./peeps.ts";
import { shareImage } from "./shareImage.ts";

const shuffled = () =>
  PEEP_IDS.map((id) => ({ id, at: Math.random() }))
    .sort((a, b) => a.at - b.at)
    .map(({ id }) => id);

/** Three optional questions in a dialog, then the card to keep or share. */
export function PeepQuiz({ onClose }: { onClose: () => void }) {
  const t = useLanguage().t.peeps;
  const dialog = useRef<HTMLDialogElement>(null);
  const [answers, setAnswers] = useState<PeepId[]>([]);
  const [order, setOrder] = useState(shuffled);
  const question = t.questions[answers.length];

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const answer = (id: PeepId) => {
    setAnswers([...answers, id]);
    setOrder(shuffled());
  };

  return (
    <dialog ref={dialog} className="peep-quiz" aria-labelledby="peep-quiz-title" onClose={onClose}>
      <button type="button" className="peep-close" aria-label={t.close} onClick={onClose}>
        ✕
      </button>
      {question ? (
        <>
          <div className="peep-dots" aria-hidden="true">
            {t.questions.map(({ title }, index) => (
              <i key={title} className={index <= answers.length ? "on" : undefined} />
            ))}
          </div>
          <h2 id="peep-quiz-title">{question.title}</h2>
          <p>{t.ask}</p>
          {order.map((id) => (
            <button
              type="button"
              key={`${String(answers.length)}-${id}`}
              className="peep-option"
              onClick={() => {
                answer(id);
              }}
            >
              {question.options[id]}
            </button>
          ))}
          <button type="button" className="peep-quiet" onClick={onClose}>
            {t.skip}
          </button>
        </>
      ) : (
        <Result
          id={winner(answers)}
          onAgain={() => {
            setAnswers([]);
          }}
        />
      )}
    </dialog>
  );
}

function Result({ id, onAgain }: { id: PeepId; onAgain: () => void }) {
  const t = useLanguage().t.peeps;
  const [image, setImage] = useState<File>();
  const [note, setNote] = useState("");
  const { name } = PEEPS[id];

  // Made ahead of the click: browsers only open windows and share menus right after one.
  useEffect(() => {
    let current = true;
    shareImage(id, t).then(
      (blob) => {
        if (current) setImage(new File([blob], `peep-${id}.png`, { type: "image/png" }));
      },
      () => {
        if (current) setNote(t.failed);
      },
    );
    return () => {
      current = false;
    };
  }, [id, t]);

  const download = (file: File) => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const share = (file: File) => {
    const text = t.post(name, `https://${SITE}/#peeps`);
    // On phones the share menu can carry the picture; a link to X cannot.
    if (
      matchMedia("(pointer: coarse)").matches &&
      "canShare" in navigator &&
      navigator.canShare({ files: [file] })
    ) {
      // Rejects when the visitor closes the menu, which needs no message.
      navigator.share({ files: [file], text }).catch(() => undefined);
      return;
    }
    const url = `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
    window.open(url, "_blank", "noopener");
    download(file);
    setNote(t.attach);
  };

  return (
    <>
      <h2 id="peep-quiz-title">{t.result(name)}</h2>
      <p>{t.resultHint}</p>
      <div className="peep-result">
        <PeepCard id={id} />
      </div>
      <button
        type="button"
        className="button"
        disabled={!image}
        onClick={() => {
          if (image) share(image);
        }}
      >
        {t.share}
      </button>
      <button
        type="button"
        className="button outline"
        disabled={!image}
        onClick={() => {
          if (image) download(image);
        }}
      >
        {t.download}
      </button>
      <p className="peep-note" role="status">
        {note}
      </p>
      <button type="button" className="peep-quiet" onClick={onAgain}>
        {t.again}
      </button>
    </>
  );
}
