import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { getQuoteSubmissionAttribution } from "@/lib/attribution";
import { quoteBrowserSession as sessionStorage } from "@/lib/quoteBrowserSession";
import { Package, Truck, MapPin, Home } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";
import { QuoteWizard, QuoteFormData } from "@/components/quote/QuoteWizard";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { useMemo } from "react";
import { useQuoteReceipt } from "@/hooks/useQuoteReceipt";
import { rememberQuoteReceipt } from "@/lib/quoteReceiptHistory";
import { rememberStorageReceipt } from "@/lib/submittedStorage";
import { SubmittedStorage } from "@/components/quote/SubmittedStorage";
import { restartQuote } from "@/lib/quoteRestart";
import { Button } from "@/components/ui/button";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { useClientFetch, useClientWorkspace } from "@/components/client/ClientWorkspace";

// Clear quote session data from sessionStorage to prevent quote reuse
const cleanupQuoteSession = () => {
  const sessionId = sessionStorage.getItem('ruku_quote_session_id');
  if (sessionId) {
    sessionStorage.removeItem(`ruku_partial_quote_${sessionId}`);
    sessionStorage.removeItem('ruku_quote_session_id');
  }
};

export default function ClientNewQuote() {
  const fetch = useClientFetch();
  const workspace = useClientWorkspace();
  const identity = useCurrentIdentity();
  const quoteSessionId = useMemo(() => crypto.randomUUID(), [workspace?.id, identity.data?.user?.id]);
  const { t, i18n } = useTranslation();
  const receiptScope = `client-new-${workspace?.id || identity.data?.user?.id || "personal"}`;
  const [receipt, setReceipt] = useQuoteReceipt(receiptScope);
  const [_, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const sidebarLinks = [
    { href: "/dashboard", label: t('dashboard.client.nav.overview'), icon: Home },
    { href: "/dashboard/moves", label: t('dashboard.client.nav.moves'), icon: Truck },
    { href: "/dashboard/quotes", label: t('dashboard.client.nav.quotes'), icon: Package },
    { href: "/dashboard/saved", label: t('dashboard.client.nav.saved'), icon: MapPin },
  ];

  const submitQuoteMutation = useMutation({
    mutationFn: async (data: QuoteFormData) => {
      // Use the partial quote ID from the wizard to finalize the existing quote
      // This prevents creating duplicate quotes
      if (!data.partialQuoteId) {
        throw new Error('No quote ID found. Please try again.');
      }
      
      const response = await fetch(`/api/quotes/${data.partialQuoteId}/link-user`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ isPartial: false, ...getQuoteSubmissionAttribution(), quoteSessionId: quoteSessionId || undefined, addOnIds: data.addOnIds || [], addOnQuantities: data.addOnQuantities || {} }),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || 'Failed to submit quote');
      }
      return response.json();
    },
    onSuccess: (result) => {
      rememberStorageReceipt(result);
      rememberQuoteReceipt(receiptScope, result.reference);
      setReceipt(result.reference);
      cleanupQuoteSession();
      toast({
        title: t('common.success'),
        description: t('quote.submitSuccess'),
      });
      queryClient.invalidateQueries({ queryKey: ['client-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['client-quotes'] });
    },
    onError: (error: Error) => {
      toast({
        title: t('common.error'),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const handleQuoteSubmit = (data: QuoteFormData) => {
    submitQuoteMutation.mutate(data);
  };

  return (
    <DashboardLayout links={sidebarLinks} userType="client">
      <div className="w-full max-w-full overflow-x-hidden px-4 py-4">
        {receipt ? <div>
          <h1>{i18n.language.startsWith("es") ? "Solicitud guardada" : "Request saved"} · {receipt}</h1>
          <SubmittedStorage reference={receipt} isSpanish={i18n.language.startsWith("es")} />
          <Button onClick={() => { restartQuote(receiptScope); setReceipt(""); setLocation("/dashboard/quotes"); }}>{i18n.language.startsWith("es") ? "Volver a Cotizaciones" : "Return to Quotes"}</Button>
        </div> : workspace?.role === "viewer" ? <p role="status">{t("common.readOnly", { defaultValue: "Solo lectura / Read only" })}</p> : <QuoteWizard
          quoteSessionId={quoteSessionId}
          skipAccountStep={true}
          isSubmitting={submitQuoteMutation.isPending}
          onSubmit={handleQuoteSubmit}
          onCancel={() => {
            cleanupQuoteSession();
            setLocation('/dashboard');
          }}
        />}
      </div>
    </DashboardLayout>
  );
}
