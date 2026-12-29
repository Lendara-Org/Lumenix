import { LanguageProvider, useLanguage } from "./i18n/language.tsx";
import { lazy, Suspense } from "react";
import { Landing } from "./landing/Landing.tsx";
import { usePath } from "./router.tsx";
import { Mascot } from "./ui/Mascot.tsx";

// The Stellar SDK is large, so only people who open the dashboard download it.
const Dashboard = lazy(() => import("./app/DashboardPage.tsx"));

const Escrow =
  import.meta.env.VITE_TW_LOCAL === "yes" && import.meta.env.VITE_PAYMENTS === "demo"
    ? lazy(() => import("./payments/EscrowPage.tsx"))
    : null;
const Payments =
  import.meta.env.VITE_PAYMENTS === "demo" || import.meta.env.VITE_PAYMENTS === "testnet"
    ? lazy(() => import("./payments/PaymentPage.tsx"))
    : null;

export function App() {
  return (
    <LanguageProvider>
      <Page />
    </LanguageProvider>
  );
}

function Page() {
  const { t } = useLanguage();
  const path = usePath();
  const PageBody =
    Escrow && path === "/escrow" ? Escrow : Payments && path === "/payments" ? Payments : Dashboard;
  if (PageBody === Dashboard && path !== "/app") return <Landing />;
  return (
    <Suspense
      fallback={
        <div className="loading-page" role="status">
          <Mascot className="mascot-hop" />
          <p>{t.shell.opening}</p>
        </div>
      }
    >
      <PageBody />
    </Suspense>
  );
}
