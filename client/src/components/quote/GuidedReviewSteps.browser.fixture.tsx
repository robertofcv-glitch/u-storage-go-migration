import { createRoot } from "react-dom/client";
import { useState } from "react";
import { GuidedReviewSteps, type GuidedStepId } from "./GuidedReviewSteps";
import "@/index.css";

function Fixture() {
  const [completed, setCompleted] = useState(false);
  const ids: GuidedStepId[] = ["contact", "route", "inventory", "estimate", "allocation", "price", "delivery"];
  return <main className="min-h-[100dvh] w-full p-3 sm:p-6">
    <button type="button" onClick={() => setCompleted(value => !value)}>Toggle contact evidence</button>
    <GuidedReviewSteps lang="en" resetKey="guided-test" steps={ids.map((id, index) => ({
      id, complete: index === 0 && completed, evidence: index === 0 && completed
        ? { actorId: "review-admin", at: "2030-01-01T12:00:00Z" } : null,
    }))}>
      {id => <div data-testid={`step-panel-${id}`}>Content for {id}</div>}
    </GuidedReviewSteps>
  </main>;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
