import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FinalQuoteReview } from "@/components/quote/FinalQuoteReview";

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

export function FinalQuoteReviewBrowserFixture() {
  return <QueryClientProvider client={client}>
    <main className="mx-auto max-w-5xl p-4">
      <FinalQuoteReview quoteId="review-draft-fixture" lang="en" canPrepare />
    </main>
  </QueryClientProvider>;
}

createRoot(document.getElementById("root")!).render(<FinalQuoteReviewBrowserFixture />);

export default FinalQuoteReviewBrowserFixture;
