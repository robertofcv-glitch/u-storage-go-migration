import "@/index.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EmailInbox } from "@/components/admin/email-inbox/EmailInbox";

function Fixture() {
  const [scope, setScope] = useState<{ customerId?: string; quoteId?: string }>({ customerId: "customer-a" });
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  return <QueryClientProvider client={queryClient}>
    <button type="button" onClick={() => setScope({ quoteId: "quote-b" })}>Cambiar alcance de prueba</button>
    <EmailInbox scope={scope} />
  </QueryClientProvider>;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
