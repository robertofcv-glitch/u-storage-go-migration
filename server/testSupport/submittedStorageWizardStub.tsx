import React from "react";
// A component-boundary fixture: storage browsing is covered by assistedStorage.browser.test.ts.
// This button exercises the real parent submission/retry/completion state machine.
export function QuoteWizard({ onSubmit, isSubmitting }: { onSubmit: (data: any) => void; isSubmitting?: boolean }) {
  return <button data-testid="fixture-submit" disabled={isSubmitting} onClick={() => onSubmit({ partialQuoteId: "saved-id" })}>Submit fixture request</button>;
}
