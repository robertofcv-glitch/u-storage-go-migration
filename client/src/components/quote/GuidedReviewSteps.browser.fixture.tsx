import { createRoot } from "react-dom/client";
import { useState } from "react";
import { GuidedReviewSteps, type GuidedStepId } from "./GuidedReviewSteps";
import { estimateApplicability, estimateInputs, estimateStatusText } from "@shared/estimateEvidence";
import "@/index.css";

function Fixture() {
  const [completed, setCompleted] = useState(false);
  const [reused, setReused] = useState(false);
  const inputs = estimateInputs({ fromAddress: "Synthetic pickup", toAddress: "Synthetic destination" },
    [{ itemName: "Sofa", quantity: 1 }])!;
  const applicability = estimateApplicability(inputs, { low: 100, high: 200, currency: "MXN", inputs }, null);
  const ids: GuidedStepId[] = ["contact", "route", "inventory", "estimate", "allocation", "price", "delivery"];
  return <main className="min-h-[100dvh] w-full p-3 sm:p-6">
    <button type="button" onClick={() => setCompleted(value => !value)}>Toggle contact evidence</button>
    <button type="button" onClick={() => setReused(true)}>Load reused estimate</button>
    <GuidedReviewSteps lang="en" resetKey="guided-test" steps={ids.map((id, index) => ({
      id, complete: (index === 0 && completed) || (id === "estimate" && reused && !!applicability.range),
      summary: id === "estimate" && reused ? estimateStatusText(applicability, "en") : undefined,
      evidence: index === 0 && completed
        ? { actorId: "review-admin", at: "2030-01-01T12:00:00Z" } : null,
    }))}>
      {id => <div data-testid={`step-panel-${id}`}>Content for {id}</div>}
    </GuidedReviewSteps>
  </main>;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
