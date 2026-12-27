import { LanguageButton, useLanguage } from "../i18n/language.tsx";
import type { ReactNode } from "react";
import { Link } from "../router.tsx";
import { Mascot } from "./Mascot.tsx";

export const GITHUB_URL = "https://github.com/Lendara-Org/Peep";

export function Header({ children, wide }: { children: ReactNode; wide?: ReactNode }) {
  const { t } = useLanguage();

  return (
    <header className="header">
      <div className="wrap header-row">
        <Link href="/" className="brand" aria-label={t.shell.home}>
          <Mascot />
          <span>Peep</span>
        </Link>
        {wide}
        <div className="header-end">
          <LanguageButton />
          {children}
        </div>
      </div>
    </header>
  );
}

export function Footer() {
  const { t } = useLanguage();

  return (
    <footer className="footer">
      <div className="wrap footer-row">
        <p>
          <strong className="display">Peep</strong> {t.shell.notice}
        </p>
        <nav aria-label={t.shell.footer}>
          <Link href="/#how-it-works">{t.shell.howItWorks}</Link>
          <Link href="/#limits">{t.shell.limits}</Link>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </nav>
      </div>
    </footer>
  );
}
