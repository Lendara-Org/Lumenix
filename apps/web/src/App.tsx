import { lazy, Suspense } from "react";
import { Landing } from "./landing/Landing.tsx";
import { usePath } from "./router.tsx";
import { Mascot } from "./ui/Mascot.tsx";

// The Stellar SDK is large, so only people who open the dashboard download it.
const Dashboard = lazy(() => import("./app/DashboardPage.tsx"));

export function App() {
  if (usePath() !== "/app") return <Landing />;
  return (
    <Suspense
      fallback={
        <div className="loading-page" role="status">
          <Mascot className="mascot-hop" />
          <p>Opening your dashboard…</p>
        </div>
      }
    >
      <Dashboard />
    </Suspense>
  );
}
