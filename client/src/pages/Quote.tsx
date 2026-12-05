import { Navbar } from "@/components/layout/Navbar";
import { quoteBrowserSession as sessionStorage } from "@/lib/quoteBrowserSession";
import { QuoteWizard, QuoteFormData } from "@/components/quote/QuoteWizard";
import { useTranslation } from "react-i18next";
import { useLocation, Link } from "wouter";
import { useState, useEffect, useRef } from "react";
import { useToast } from "@/hooks/use-toast";
import { captureAttribution, getAttribution, getQuoteSubmissionAttribution } from "@/lib/attribution";
import { useAuth } from "@/hooks/useAuth";
import { PARTNER_THEMES } from "@/lib/partnerThemes";
import { SEO, structuredData } from "@/components/SEO";
import { clearManagedQuoteDraft, takeManagedQuoteDraft } from "@/lib/managedSignup";
import { QuoteSubmissionConfirmation } from "@/components/quote/QuoteSubmissionConfirmation";
import { CoverageRecoveryDialog } from "@/components/coverage/CoverageRecoveryDialog";
import { CoverageCommercialContact } from "@/components/coverage/CoverageCommercialContact";
import type { CoverageResult } from "@/components/coverage/coverage-api";
import { rememberQuoteReceipt } from "@/lib/quoteReceiptHistory";
import { useQuoteReceipt } from "@/hooks/useQuoteReceipt";
import { restartQuote } from "@/lib/quoteRestart";
import { QuotePreviousReferences } from "@/components/quote/QuotePreviousReferences";
import { rememberStorageReceipt } from "@/lib/submittedStorage";

export default function Quote() {
  const { t, i18n } = useTranslation();
  const [_, setLocation] = useLocation();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [receipt, setReceipt] = useQuoteReceipt("public");
  const submitting = useRef(false);
  const { toast } = useToast();
  const { user, isAuthenticated, isLoading } = useAuth();
  const isSpanish = i18n.language === "es";
  const [coverageFailure,setCoverageFailure]=useState<CoverageResult|null>(null);
  const [coverageOpen,setCoverageOpen]=useState(false);
  const coverageRecovery=<>
    <QuotePreviousReferences isSpanish={isSpanish} />
    {coverageFailure && <div role="alert" className="mx-auto max-w-5xl rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
      <p>{coverageFailure.code === "COVERAGE_OUTSIDE"
        ? (isSpanish ? "Una dirección está fuera del área de servicio. Tus datos se conservan; puedes corregirla." : "An address is outside the service area. Your input is preserved; you can correct it.")
        : (isSpanish?"Revisa el área de servicio antes de enviar. Tus datos se conservan.":"Review the service area before submitting. Your input is preserved.")}</p>
      <button className="mt-2 underline" onClick={()=>setCoverageOpen(true)}>{isSpanish?"Ver área de servicio":"View service area"}</button>
      {coverageFailure.code === "COVERAGE_OUTSIDE" && <CoverageCommercialContact isSpanish={isSpanish} />}
    </div>}
    <CoverageRecoveryDialog open={coverageOpen} onOpenChange={setCoverageOpen} evidence={coverageFailure} code={coverageFailure?.code}
      onChangeAddress={()=>{setCoverageOpen(false);document.querySelector<HTMLButtonElement>('[data-testid="step-indicator-details"]')?.click();}} />
  </>;
  
  const params = new URLSearchParams(window.location.search);
  const partner = params.get('partner');
  const partnerTheme = partner ? PARTNER_THEMES[partner] : undefined;

  useEffect(() => {
    captureAttribution();
  }, []);

  // Helper to clean up quote session storage after successful submission
  const cleanupQuoteSession = () => {
    const sessionId = sessionStorage.getItem('ruku_quote_session_id');
    if (sessionId) {
      sessionStorage.removeItem(`ruku_partial_quote_${sessionId}`);
      sessionStorage.removeItem(`ruku_quote_draft_${sessionId}`);
      sessionStorage.removeItem('ruku_quote_session_id');
    }
  };

  const handleLoggedInSubmit = async (data: QuoteFormData) => {
    if (submitting.current) return;
    submitting.current = true;
    setIsSubmitting(true);
    
    try {
      const draftId = data.partialQuoteId || sessionStorage.getItem(`ruku_partial_quote_${sessionStorage.getItem("ruku_quote_session_id")}`);
      if (draftId) {
        const quoteSessionId = sessionStorage.getItem('ruku_quote_session_id');
        const linkResponse = await fetch(`/api/quotes/${draftId}/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept-Language': isSpanish ? "es" : "en" },
          credentials: 'include',
          body: JSON.stringify({
            isPartial: false,
            ...getQuoteSubmissionAttribution(),
            partner: partner || undefined,
            quoteSessionId: quoteSessionId || undefined,
            addOnIds: data.addOnIds || [],
            addOnQuantities: data.addOnQuantities || {},
          }),
        });

        if (!linkResponse.ok) {
          const error = await linkResponse.json();
          if(error.code?.startsWith("COVERAGE_")) {setCoverageFailure({...error,ok:false});setCoverageOpen(true);}
          throw new Error(error.message || (isSpanish ? 'Error al vincular la cotización' : 'Failed to link quote'));
        }
        const result = await linkResponse.json();
        rememberStorageReceipt(result);
        sessionStorage.setItem("quote_submission_receipt", result.reference);
        rememberQuoteReceipt("public", result.reference);
        setReceipt(result.reference);
      } else {
        // For logged-in users, we should always have a partialQuoteId from the wizard
        // If missing, log an error and throw - don't create a duplicate quote
        console.error('[Quote] Missing partialQuoteId for logged-in user submission. This indicates a state management issue.');
        throw new Error(isSpanish 
          ? 'Error interno: no se encontró la cotización. Por favor intenta de nuevo.' 
          : 'Internal error: quote not found. Please try again.');
      }

      // Clean up session storage after successful submission
      cleanupQuoteSession();
      clearManagedQuoteDraft();

      toast({
        title: isSpanish ? "¡Cotización enviada!" : "Quote submitted!",
        description: isSpanish 
          ? "Guarda tu folio. Puedes verificar tu correo para consultar la cotización."
          : "Save your reference. You can verify your email to view the quote.",
      });

    } catch (error: any) {
      toast({
        title: isSpanish ? "Error" : "Error",
        description: error.message,
        variant: "destructive",
      });
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  };

  const handleGuestSubmit = async (data: QuoteFormData) => {
    await handleLoggedInSubmit(data);
  };

  const handleSubmit = isAuthenticated ? handleLoggedInSubmit : handleGuestSubmit;
  const resumedSignup = useRef(false);
  const [restoredDraft, setRestoredDraft] = useState<Record<string, unknown> | undefined>();

  useEffect(() => {
    if (!isAuthenticated || resumedSignup.current) return;
    const draft = takeManagedQuoteDraft(window.location.pathname + window.location.search);
    if (!draft) return;
    resumedSignup.current = true;
    setRestoredDraft(draft);
    void handleLoggedInSubmit(draft as unknown as QuoteFormData);
  }, [isAuthenticated]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 font-sans flex items-center justify-center">
        <div className="text-center">
          <div className="w-8 h-8 border-4 border-[#4E2069] border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
          <p className="text-slate-500">{isSpanish ? 'Cargando...' : 'Loading...'}</p>
        </div>
      </div>
    );
  }

  if (receipt) return (
    <div className="min-h-screen bg-[#FBF9F6]">
      <Navbar />
      <QuoteSubmissionConfirmation reference={receipt} isSpanish={isSpanish} onRestart={() => {
        restartQuote("public"); setRestoredDraft(undefined); setReceipt(""); window.scrollTo(0, 0);
      }} />
    </div>
  );

  if (partnerTheme) {
    return (
      <div className="public-quote-capture min-h-[100dvh] font-sans pb-20 bg-[#FBF9F6]">
        {coverageRecovery}
        {/* Partner-branded header */}
        <header className="sticky top-0 z-50 w-full bg-white border-b border-slate-200 shadow-sm">
          <div className="container flex h-16 items-center justify-between px-4 md:px-6">
            <Link href="/u-storage" className="flex items-center gap-3">
              {partnerTheme.logo && (
                <img src={partnerTheme.logo} alt={partnerTheme.name} className="h-8 object-contain" />
              )}
              <span className="text-sm text-slate-400 hidden sm:inline">×</span>
              <img src="/logo.png" alt="U-Storage Go" className="h-6 w-auto object-contain hidden sm:inline" />
            </Link>
            
            <div className="text-center flex-1">
              <span className="text-sm font-medium" style={{ color: partnerTheme.primaryColor }}>
                {partnerTheme.headerText}
              </span>
            </div>

            <Link href="/u-storage" className="text-sm text-slate-500 hover:text-slate-700">
              {isSpanish ? 'Volver' : 'Back'}
            </Link>
          </div>
        </header>
        
        <div className="w-full px-4 md:px-6 lg:px-8 pt-6">
          <QuoteWizard
            submitBeforeAccess
            isSubmitting={isSubmitting}
            skipAccountStep={isAuthenticated}
            onSubmit={handleSubmit}
            initialFromAddress={params.get('from') || ""}
            initialToAddress={params.get('to') || ""}
            initialFromPlaceId={params.get('fromPlaceId') || ""}
            initialToPlaceId={params.get('toPlaceId') || ""}
            initialFromBranchId={params.get('fromBranchId') || undefined}
            initialToBranchId={params.get('toBranchId') || undefined}
            initialContactName={user?.fullName || ""}
            initialContactEmail={user?.email || ""}
            partnerTheme={partnerTheme}
            initialDraftData={restoredDraft}
          />
        </div>
      </div>
    );
  }

  const quoteFaqs = [
    {
      question: isSpanish ? "¿Cómo funciona la cotización?" : "How does the quote work?",
      answer: isSpanish 
         ? "Selecciona una sucursal U-Storage oficial como origen o destino, agrega tus detalles y recibe un estimado inicial."
         : "Select an official U-Storage branch as your origin or destination, add your details, and receive an initial estimate."
    },
    {
      question: isSpanish ? "¿Cuánto cuesta una mudanza?" : "How much does a move cost?",
      answer: isSpanish
        ? "El costo depende del volumen de artículos, la distancia y servicios adicionales como empaque o almacenamiento."
        : "The cost depends on the volume of items, distance, and additional services like packing or storage."
    },
    {
      question: isSpanish ? "¿Quién realiza mi mudanza?" : "Who performs my move?",
      answer: isSpanish
        ? "Tu mudanza la realizan los equipos propios de U-Storage Go: personal capacitado, identificado y asegurado, con camiones propios."
        : "Your move is carried out by U-Storage Go's own crews: trained, identified, and insured staff using our own trucks."
    }
  ];

  return (
    <div className="public-quote-capture min-h-[100dvh] bg-[#FBF9F6] font-sans pb-20">
      {coverageRecovery}
      <SEO
        title={isSpanish ? "Cotización de Mudanza" : "Moving Quote"}
        description={isSpanish 
          ? "Obtén una cotización instantánea para tu mudanza con U-Storage Go. Precios transparentes y agenda tu mudanza fácilmente."
          : "Get an instant quote for your move with U-Storage Go. Transparent pricing and easy scheduling."}
        structuredData={structuredData.faqPage(quoteFaqs)}
      />
      <Navbar />
      
      <div className="w-full px-4 md:px-6 lg:px-8 pt-6">
        <QuoteWizard
          submitBeforeAccess
          isSubmitting={isSubmitting}
          skipAccountStep={isAuthenticated}
          onSubmit={handleSubmit}
          initialFromAddress={params.get('from') || ""}
          initialToAddress={params.get('to') || ""}
          initialFromPlaceId={params.get('fromPlaceId') || ""}
          initialToPlaceId={params.get('toPlaceId') || ""}
          initialFromBranchId={params.get('fromBranchId') || undefined}
          initialToBranchId={params.get('toBranchId') || undefined}
          initialContactName={user?.fullName || ""}
          initialContactEmail={user?.email || ""}
          initialDraftData={restoredDraft}
        />
      </div>
    </div>
  );
}
