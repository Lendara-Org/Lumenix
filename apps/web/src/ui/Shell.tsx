import type { ReactNode } from "react";
import { Link } from "../router.tsx";
import { Mascot } from "./Mascot.tsx";

export const GITHUB_URL = "https://github.com/Lendara-Org/Peep";

export function Header({ children, wide }: { children: ReactNode; wide?: ReactNode }) {
  return (
    <header className="header">
      <div className="wrap header-row">
        <Link href="/" className="brand" aria-label="Peep, home">
          <Mascot />
          <span>Peep</span>
        </Link>
        {wide}
        <div className="header-end">{children}</div>
      </div>
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div className="wrap footer-row">
        <p>
          <strong className="display">Peep</strong> Stellar testnet. Contracts not audited.
        </p>
        <nav aria-label="Footer">
          <Link href="/#how-it-works">How it works</Link>
          <Link href="/#limits">Limits</Link>
          <a href={GITHUB_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </nav>
      </div>
    </footer>
  );
}
