import { useEffect, useRef, useState } from "react";
import { useLanguage } from "../i18n/language.tsx";
import { PeepCard } from "./PeepCard.tsx";
import { PEEP_IDS, PEEPS, sharePage, SITE, winner, type PeepId } from "./peeps.ts";
import { shareImage } from "./shareImage.ts";
import { useShareVideo } from "./useShareVideo.ts";

const shuffled = () =>
  PEEP_IDS.map((id) => ({ id, at: Math.random() }))
    .sort((a, b) => a.at - b.at)
    .map(({ id }) => id);

/** Three optional questions in a dialog, then the card to keep or share. */
export function PeepQuiz({ onClose }: { onClose: () => void }) {
  const { language, t: messages } = useLanguage();
  const t = messages.peeps;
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
          key={language}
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
  const { language, t: messages } = useLanguage();
  const t = messages.peeps;
  const [image, setImage] = useState<File>();
  const [imageFailed, setImageFailed] = useState(false);
  const [shareFailed, setShareFailed] = useState(false);
  const { name } = PEEPS[id];

  // Made ahead, so that the download starts as soon as it is asked for.
  useEffect(() => {
    let current = true;
    shareImage(id, t).then(
      (blob) => {
        if (current) setImage(new File([blob], `peep-${id}.png`, { type: "image/png" }));
      },
      () => {
        if (current) setImageFailed(true);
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

  const page = sharePage(id, language);
  const text = t.post(name, `https://${SITE}/p/${page}`);
  const intent = `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
  // Desktop goes straight to X. Use the device picker for files on touch devices.
  const native =
    matchMedia("(pointer: coarse)").matches &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function";
  const video = useShareVideo(page, native);
  // Test each attachment together with the actual post before opening the picker.
  const file =
    native && !shareFailed
      ? [video, image].find((item) => item && navigator.canShare({ files: [item], text }))
      : undefined;
  const preparing = native && !file && !image && !imageFailed && !shareFailed;

  const share = async (attachment: File) => {
    try {
      await navigator.share({ files: [attachment], text });
    } catch (error) {
      // Cancelling the picker must never open X or change the next attempt.
      if (error && typeof error === "object" && "name" in error && error.name === "AbortError")
        return;
      setShareFailed(true);
    }
  };
  return (
    <>
      <h2 id="peep-quiz-title">{t.result(name)}</h2>
      <p>{t.resultHint}</p>
      <div className="peep-result">
        <PeepCard id={id} />
      </div>
      {file || preparing ? (
        <button
          type="button"
          className="button"
          disabled={!file}
          onClick={() => {
            if (file) void share(file);
          }}
        >
          {preparing ? t.preparing : t.share}
        </button>
      ) : (
        <a className="button" href={intent} target="_blank" rel="noreferrer">
          {t.share}
        </a>
      )}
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
        {shareFailed ? t.shareFailed : imageFailed ? t.failed : null}
      </p>
      <button type="button" className="peep-quiet" onClick={onAgain}>
        {t.again}
      </button>
    </>
  );
}
