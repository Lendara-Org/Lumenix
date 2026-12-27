import { LanguageProvider, useLanguage } from "./i18n/language.tsx";
import { lazy, Suspense } from "react";
import { Landing } from "./landing/Landing.tsx";
import { usePath } from "./router.tsx";
import { Mascot } from "./ui/Mascot.tsx";

// The Stellar SDK is large, so only people who open the dashboard download it.
const Dashboard = lazy(() => import("./app/DashboardPage.tsx"));

export function App() {
  return (
    <LanguageProvider>
      <Page />
    </LanguageProvider>
  );
}

function Page() {
  const { t } = useLanguage();
  if (usePath() !== "/app") return <Landing />;
  return (
    <Suspense
      fallback={
        <div className="loading-page" role="status">
          <Mascot className="mascot-hop" />
          <p>{t.shell.opening}</p>
        </div>
      }
    >
      <Dashboard />
    </Suspense>
  );
}
