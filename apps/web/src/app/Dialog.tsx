import { useLanguage } from "../i18n/language.tsx";
import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "../ui/Icon.tsx";

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** The browser keeps the focus inside and closes it with Escape. */
export function Dialog({ title, onClose, children }: DialogProps) {
  const { t } = useLanguage();

  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="round-button"
          aria-label={t.dashboard.close}
          onClick={onClose}
        >
          <Icon name="cross" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
