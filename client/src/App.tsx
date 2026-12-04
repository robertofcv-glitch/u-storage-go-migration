import { Fragment, lazy, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { usePlatformPolicyStream } from "@/hooks/usePlatformPolicyStream";
import { Switch, Route, Redirect, useLocation } from "wouter";
import { ClerkShell } from "@/components/ClerkShell";
import { SessionRecoveryBoundary } from "@/components/SessionRecoveryBoundary";
import { SessionQueries, useRetireAuthorizationCache } from "@/components/SessionQueries";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";
import ManagedSignIn from "@/pages/ManagedSignIn";
import { AuthenticateWithRedirectCallback } from "@clerk/react";
import { PostSignInRedirect } from "@/components/PostSignInRedirect";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Button } from "@/components/ui/button";
import { getAdminSidebarLinks } from "@/lib/adminSidebar";
import { ClientWorkspaceProvider, ClientWorkspaceContent } from "@/components/client/ClientWorkspace";
import { useAuth } from "@/hooks/useAuth";
import { useQueryClient } from "@tanstack/react-query";
import { DashboardSection, SectionLoading } from "@/components/DashboardSection";
import { IdentityGate } from "@/components/AuthorizationBoundary";
import { getClientSidebarLinks } from "@/lib/clientSidebar";
import { getPartnerSidebarLinks } from "@/lib/partnerSidebar";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { Toaster } from "@/components/ui/toaster";
import { QuoteLimitRecovery } from "@/components/quote/QuoteLimitRecovery";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ProtectedRoute, MoverRoute, AdminRoute } from "@/components/ProtectedRoute";
import { usePageTracking } from "@/hooks/usePageTracking";
import { useTranslation } from "react-i18next";
import { AnalyticsScripts } from "@/components/AnalyticsScripts";
import { MobileBottomNav } from "@/components/layout/MobileBottomNav";
import NotFound from "@/pages/not-found";
import { PartnerCompanyProvider } from "@/contexts/PartnerCompanyContext";
import { partnerLanding, partnerPathAllowed } from "@shared/partnerAccess";
import { PartnerWorkGuard } from "@/components/mover/PartnerWorkGuard";
import { PublicArrivalCapture } from "@/components/PublicArrivalCapture";
import { useAssistedCaptureNavigation } from "@/hooks/useAssistedCaptureNavigation";
import { CAMPAIGN_PAGE } from "@shared/campaignLinks";

const Home = lazy(() => import("@/pages/Home"));
const Quote = lazy(() => import("@/pages/Quote"));

const QuoteAccess = lazy(() => import("@/pages/QuoteAccess"));
const QRLanding = lazy(() => import("@/pages/QRLanding"));
const MudanzaReserva = lazy(() => import("@/pages/MudanzaReserva"));
const About = lazy(() => import("@/pages/About"));
const PartnersLanding = lazy(() => import("@/pages/PartnersLanding"));
const PartnerOnboarding = lazy(() => import("@/pages/PartnerOnboarding"));
const ManagedAccount = lazy(() => import("@/pages/ManagedAccount"));
const StaffAccess = lazy(() => import("@/pages/StaffAccess"));
const AdminInvitation = lazy(() => import("@/pages/AdminInvitation"));

const ClientOverview = lazy(() => import("@/pages/client/ClientOverview"));
const ClientQuotes = lazy(() => import("@/pages/client/ClientQuotes"));
const ClientQuoteDetails = lazy(() => import("@/pages/client/ClientQuoteDetails"));
const ClientMoves = lazy(() => import("@/pages/client/ClientMoves"));
const ClientSaved = lazy(() => import("@/pages/client/ClientSaved"));
const ClientCompany = lazy(() => import("@/pages/client/ClientCompany"));
const AcceptClientCompanyInvitation = lazy(() => import("@/pages/client/AcceptCompanyInvitation"));
const ClientNewQuote = lazy(() => import("@/pages/client/ClientNewQuote"));

const MoverOverview = lazy(() => import("@/pages/mover/MoverOverview"));
const MoverProfile = lazy(() => import("@/pages/mover/MoverProfile"));
const MoverCompany = lazy(() => import("@/pages/mover/MoverCompany"));
const MoverDocuments = lazy(() => import("@/pages/mover/MoverDocuments"));
const MoverJobs = lazy(() => import("@/pages/mover/MoverJobs"));
const MoverQuotesPage = lazy(() => import("@/pages/mover/MoverQuotesPage"));
const MoverFleet = lazy(() => import("@/pages/mover/MoverFleet"));
const MoverDrivers = lazy(() => import("@/pages/mover/MoverDrivers"));

const MoverCalendar = lazy(() => import("@/pages/mover/MoverCalendar"));
const OperationalJobs = lazy(() => import("@/pages/mover/OperationalJobs"));
const OperationalProfile = lazy(() => import("@/pages/mover/OperationalProfile"));
const AcceptCompanyInvitation = lazy(() => import("@/pages/mover/AcceptCompanyInvitation"));

const AdminOverview = lazy(() => import("@/pages/admin/AdminOverview"));
const AdminQuotes = lazy(() => import("@/pages/admin/AdminQuotes"));
const AdminCommercialOverview = lazy(() => import("@/pages/admin/AdminCommercialOverview"));
const AdminAssistedSales = lazy(() => import("@/pages/admin/AdminAssistedSales"));
const AdminQuoteStages = lazy(() => import("@/pages/admin/AdminQuoteStages"));
const AdminAssistedQuote = lazy(() => import("@/pages/admin/AdminAssistedQuote"));
const AdminQuoteDetails = lazy(() => import("@/pages/admin/AdminQuoteDetails"));
const AdminUstorage = lazy(() => import("@/pages/admin/AdminUstorage"));
const AdminWorkflowStatuses = lazy(() => import("@/pages/admin/AdminWorkflowStatuses"));
const AdminUserDetails = lazy(() => import("@/pages/admin/AdminUserDetails"));
const MoverCompatibility = lazy(() => import("@/pages/admin/MoverCompatibility"));
const AdminPartners = lazy(() => import("@/pages/admin/AdminPartners"));
const AdminAdminDetails = lazy(() => import("@/pages/admin/AdminAdminDetails"));
const AdminSettings = lazy(() => import("@/pages/admin/AdminSettings"));
const AdminActivity = lazy(() => import("@/pages/admin/AdminActivity"));
const AdminRatings = lazy(() => import("@/pages/admin/AdminRatings"));
const AdminCommunications = lazy(() => import("@/pages/admin/AdminCommunications"));
const AdminInbox = lazy(() => import("@/pages/admin/AdminInbox"));
const AdminWhatsAppInboxRedirect = lazy(() => import("@/pages/admin/AdminWhatsAppInboxRedirect"));
const AdminCommunicationSettings = lazy(() => import("@/pages/admin/AdminCommunicationSettings"));
const AdminDatabase = lazy(() => import("@/pages/admin/AdminDatabase"));
const AdminAIAgent = lazy(() => import("@/pages/admin/AdminAIAgent"));
const AdminPricing = lazy(() => import("@/pages/admin/AdminPricing"));
const AdminInventory = lazy(() => import("@/pages/admin/AdminInventory"));
const AdminAnalytics = lazy(() => import("@/pages/admin/AdminAnalytics"));
const AdminWebsiteAnalytics = lazy(() => import("@/pages/admin/AdminWebsiteAnalytics"));
const AdminCampaignLinks = lazy(() => import("@/pages/admin/AdminCampaignLinks"));
const AdminSeoMarketing = lazy(() => import("@/pages/admin/AdminSeoMarketing"));
const AdminBlog = lazy(() => import("@/pages/admin/AdminBlog"));
const AdminPayments = lazy(() => import("@/pages/admin/AdminPayments"));
const AdminAncillaryServices = lazy(() => import("@/pages/admin/AdminAncillaryServices"));
const AdminPartnerDocuments = lazy(() => import("@/pages/admin/AdminPartnerDocuments"));
const TokuCheckout = lazy(() => import("@/pages/TokuCheckout"));
const AdminServices = lazy(() => import("@/pages/admin/AdminServices"));
const AdminServiceOverview = lazy(() => import("@/pages/admin/AdminServices").then(module => ({ default: module.AdminServiceOverview })));
const AdminServiceStages = lazy(() => import("@/pages/admin/AdminServices").then(module => ({ default: module.AdminServiceStages })));
const AdminServiceDetails = lazy(() => import("@/pages/admin/AdminServiceDetails"));
const ServiceSurveyConfiguration = lazy(() => import("@/components/services/ServiceSurvey").then(module => ({ default: module.ServiceSurveyConfiguration })));
const PublicServiceSurvey = lazy(() => import("@/components/services/ServiceSurvey").then(module => ({ default: module.PublicServiceSurvey })));
const AdminWhatsAppInbox = lazy(() => import("@/pages/admin/AdminWhatsAppInbox"));
const AdminUsuarios = lazy(() => import("@/pages/admin/AdminUsuarios"));
const AdminClaudeConnections = lazy(() => import("@/pages/admin/AdminClaudeConnections"));
const AdminCompanyDetails = lazy(() => import("@/pages/admin/AdminCompanyDetails"));
const AdminAdmins = lazy(() => import("@/pages/admin/AdminAdmins"));
const AdminPlatformRoles = lazy(() => import("@/pages/admin/AdminPlatformRoles"));
const Blog = lazy(() => import("@/pages/Blog"));
const BlogArticle = lazy(() => import("@/pages/BlogArticle"));
const UStorageEmbed = lazy(() => import("@/pages/UStorageEmbed"));
const UStorageHostDemo = lazy(() => import("@/pages/UStorageHostDemo"));
const PitchSlide4 = lazy(() => import("@/pages/PitchSlide4"));
const Presentation = lazy(() => import("@/pages/Presentation"));

function RouteFallback() {
  return (
     <div className="min-h-screen flex items-center justify-center bg-[var(--usg-paper)]">
       <div className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--usg-orange)] border-t-transparent" />
    </div>
  );
}

function Router() {
  useAssistedCaptureNavigation();
  const [location] = useLocation();
  const { t, i18n } = useTranslation();

  // Personal grant revocation remains reachable even after staff role removal.
  // The server owns eligibility and every consent/read authorization check.
  if (location === "/admin/dashboard/claude-connections") return <ClaudeConnectionAccess />;

  if (location === "/dashboard" || location.startsWith("/dashboard/")) {
    return <ClientDashboardAccess>
      <ClientWorkspaceProvider><DashboardLayout links={getClientSidebarLinks(t)} userType="client">
        <ClientWorkspaceContent><DashboardSection><Switch>
          <Route path="/dashboard" component={ClientOverview} />
          <Route path="/dashboard/quotes" component={ClientQuotes} />
          <Route path="/dashboard/quotes/:quoteId" component={ClientQuoteDetails} />
          <Route path="/dashboard/moves" component={ClientMoves} />
          <Route path="/dashboard/saved" component={ClientSaved} />
          <Route path="/dashboard/company" component={ClientCompany} />
          <Route path="/dashboard/new-quote" component={ClientNewQuote} />
          <Route component={NotFound} />
        </Switch></DashboardSection></ClientWorkspaceContent>
      </DashboardLayout></ClientWorkspaceProvider>
    </ClientDashboardAccess>;
  }

  if (location === "/mover/dashboard" || location.startsWith("/mover/dashboard/")) {
    return <MoverRoute>
      <DashboardLayout links={getPartnerSidebarLinks(t, i18n.language)} userType="mover">
        <PartnerDashboardContent />
      </DashboardLayout>
    </MoverRoute>;
  }

  if (location === "/admin/dashboard" || location.startsWith("/admin/dashboard/")) {
    return (
      <AdminRoute>
        <DashboardLayout links={getAdminSidebarLinks(i18n.language)} userType="admin">
          <DashboardSection>
            <Switch>
              <Route path="/admin/dashboard" component={AdminOverview} />
              <Route path="/admin/dashboard/analytics" component={AdminAnalytics} />
              <Route path="/admin/dashboard/website-analytics" component={AdminWebsiteAnalytics} />
              <Route path={CAMPAIGN_PAGE} component={AdminCampaignLinks} />
               <Route path="/admin/dashboard/commercial-overview" component={AdminCommercialOverview} />
               <Route path="/admin/dashboard/assisted-sales" component={AdminAssistedSales} />
               <Route path="/admin/dashboard/quote-stages" component={AdminQuoteStages} />
               <Route path="/admin/dashboard/quotes/assisted" component={AdminAssistedQuote} />
               <Route path="/admin/dashboard/quotes/assisted/:draftId" component={AdminAssistedQuote} />
               <Route path="/admin/dashboard/quotes" component={AdminQuotes} />
               <Route path="/admin/dashboard/quotes/:quoteId" component={AdminQuoteDetails} />
               <Route path="/admin/dashboard/service-overview" component={AdminServiceOverview} />
               <Route path="/admin/dashboard/service-stages" component={AdminServiceStages} />
               <Route path="/admin/dashboard/services/:serviceId" component={AdminServiceDetails} />
                <Route path="/admin/dashboard/service-surveys" component={ServiceSurveyConfiguration} />
               <Route path="/admin/dashboard/services" component={AdminServices} />
              <Route path="/admin/dashboard/workflow-statuses" component={AdminWorkflowStatuses} />
              <Route path="/admin/dashboard/usuarios" component={AdminUsuarios} />
              <Route path="/admin/dashboard/companies/:companyId" component={AdminCompanyDetails} />
               <Route path="/admin/dashboard/partners" component={AdminPartners} />
               <Route path="/admin/dashboard/partners/:partnerId" component={AdminPartners} />
              <Route path="/admin/dashboard/roles/new" component={AdminPlatformRoles} />
              <Route path="/admin/dashboard/roles/:roleId" component={AdminPlatformRoles} />
              <Route path="/admin/dashboard/roles" component={AdminPlatformRoles} />
              <Route path="/admin/dashboard/users"><Redirect to="/admin/dashboard/usuarios?tab=users" /></Route>
              <Route path="/admin/dashboard/users/:userId" component={AdminUserDetails} />
                <Route path="/admin/dashboard/movers"><LegacyMoverDirectory /></Route>
               <Route path="/admin/dashboard/movers/:moverId" component={MoverCompatibility} />
              {/* Administrator lists now live in the Organization command center.
                  Keep this URL as a deep-link-compatible redirect. */}
              <Route path="/admin/dashboard/admins"><Redirect to="/admin/dashboard/usuarios?tab=administration" /></Route>
              <Route path="/admin/dashboard/admins/:adminId">{params => <Redirect to={`/admin/dashboard/users/${params.adminId}?section=access&returnTo=${encodeURIComponent("/admin/dashboard/usuarios?tab=administration")}`} />}</Route>
              <Route path="/admin/dashboard/activity" component={AdminActivity} />
              <Route path="/admin/dashboard/ratings" component={AdminRatings} />
              <Route path="/admin/dashboard/inbox" component={AdminInbox} />
              <Route path="/admin/dashboard/communications" component={AdminCommunications} />
               <Route path="/admin/dashboard/communication-settings" component={AdminCommunicationSettings} />
              <Route path="/admin/dashboard/database" component={AdminDatabase} />
              <Route path="/admin/dashboard/ai-agent" component={AdminAIAgent} />
              <Route path="/admin/dashboard/pricing" component={AdminPricing} />
              <Route path="/admin/dashboard/ustorage" component={AdminUstorage} />
              <Route path="/admin/dashboard/inventory" component={AdminInventory} />
              <Route path="/admin/dashboard/seo-marketing" component={AdminSeoMarketing} />
              <Route path="/admin/dashboard/blog" component={AdminBlog} />
              <Route path="/admin/dashboard/payments" component={AdminPayments} />
              <Route path="/admin/dashboard/ancillary-services" component={AdminAncillaryServices} />
              <Route path="/admin/dashboard/partner-documents" component={AdminPartnerDocuments} />
               <Route path="/admin/dashboard/whatsapp-inbox/legacy" component={AdminWhatsAppInbox} />
               <Route path="/admin/dashboard/whatsapp-inbox" component={AdminWhatsAppInboxRedirect} />
              <Route path="/admin/dashboard/settings" component={AdminSettings} />
              <Route component={NotFound} />
            </Switch>
          </DashboardSection>
        </DashboardLayout>
      </AdminRoute>
    );
  }

  return (
    <Suspense fallback={<RouteFallback />}>
    <Switch>
      {/* Public routes */}
      <Route path="/" component={Home} />
      <Route path="/pay/toku/:token" component={TokuCheckout} />
      <Route path="/encuesta" component={PublicServiceSurvey} />
      <Route path="/sign-in/*?">{() => <ManagedSignIn />}</Route>
      <Route path="/sign-up/*?">{() => <ManagedSignIn signup />}</Route>
      <Route path="/auth/continue" component={PostSignInRedirect} />
      <Route path="/staff-access" component={StaffAccess} />
      <Route path="/admin-invitation" component={AdminInvitation} />
      <Route path="/account/*?" component={ManagedAccount} />
      {/* Permanent printed-QR entry point; all case/slash variants share this page. */}
      <Route path={/^\/qr\/?$/i} component={QRLanding} />
      {/* Canonical, embeddable u-storage experience (single source of truth). */}
      <Route path="/embed/u-storage" component={UStorageEmbed} />
      {/* Demo of the embed hosted inside a recreation of the real u-storage.com.mx page. */}
      <Route path="/iframe" component={UStorageHostDemo} />
      <Route path="/u-storage" component={UStorageHostDemo} />
      <Route path="/login">{() => <Redirect to="/sign-in" />}</Route>
      <Route path="/quote" component={Quote} />
      <Route path="/quote-access/sso-callback">{() => <AuthenticateWithRedirectCallback signInUrl="/quote-access" signUpUrl="/quote-access" />}</Route>
      <Route path="/quote-access" component={QuoteAccess} />
      <Route path="/mudanza/reserva" component={MudanzaReserva} />
      <Route path="/about" component={About} />
      <Route path="/blog" component={Blog} />
      <Route path="/blog/:slug" component={BlogArticle} />
      <Route path="/mover" component={PartnersLanding} />
      <Route path="/mover/onboarding" component={PartnerOnboarding} />
      <Route path="/mover/invitations/:token" component={AcceptCompanyInvitation} />
      <Route path="/admin" component={PostSignInRedirect} />
      <Route path="/reset-password">{() => <Redirect to="/sign-in" />}</Route>
      <Route path="/accept-company-invitation/:token" component={AcceptClientCompanyInvitation} />
      <Route path="/pitch/slide4" component={PitchSlide4} />
      <Route path="/presentation" component={Presentation} />
      
      <Route component={NotFound} />
    </Switch>
    </Suspense>
  );
}

function ClaudeConnectionAccess() {
  const auth = useAuth();
  const [, navigate] = useLocation();
  const continuation = window.location.pathname + window.location.search;
  useEffect(() => {
    if (!auth.isLoading && !auth.clerkSignedIn) {
      try { window.sessionStorage.setItem("launch_return_to", continuation); } catch { /* Sign-in remains available; consent must be restarted */ }
      navigate("/sign-in", { replace: true });
    }
  }, [auth.isLoading, auth.clerkSignedIn, continuation, navigate]);
  if (auth.isLoading || !auth.clerkSignedIn) return <RouteFallback />;
  if (auth.identityError) return <IdentityAccessStatus />;
  return <Suspense fallback={<RouteFallback />}><AdminClaudeConnections /></Suspense>;
}

function LegacyMoverDirectory() {
  const search = window.location.search;
  return <Redirect to={`/admin/dashboard/partners${search}`} />;
}

// Keep the component type stable even for the membership-only company route.
function ClientDashboardAccess({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ProtectedRoute allowedRoles={["client", "admin"]} allowClientCompanyMembership={location === "/dashboard/company"}>{children}</ProtectedRoute>;
}

function PartnerDashboardContent() {
  const company = usePartnerCompany();
  const { i18n } = useTranslation();
  const [location, navigate] = useLocation();
  if (company.loading || company.switching) return <SectionLoading />;
  if (company.error) return <div role="alert" className="rounded-xl border border-destructive/30 p-6">{i18n.language.startsWith("es") ? "No se pudo verificar el acceso a la empresa." : "Could not verify company access."}<button className="ml-3 underline" onClick={() => company.refetch()}>{i18n.language.startsWith("es") ? "Reintentar" : "Retry"}</button></div>;
  if (!company.active) return <section className="mx-auto w-full max-w-3xl space-y-4 rounded-2xl border border-[#e7dfea] bg-[#fbf8fc] p-5 sm:p-7">
    <p className="text-xs font-bold uppercase tracking-[.18em] text-[#754e7b]">{i18n.language.startsWith("es") ? "Contexto de empresa" : "Company context"}</p>
    <h1 className="text-2xl font-semibold text-[#382443]">{i18n.language.startsWith("es") ? "Selecciona una empresa" : "Choose a company"}</h1>
    <p className="text-sm text-muted-foreground">{i18n.language.startsWith("es") ? "No se abrirá otra empresa automáticamente. Elige una empresa a la que tengas acceso." : "Another company will not be selected automatically. Choose a company you can access."}</p>
    {company.companies.length ? <div className="grid gap-2">{company.companies.map(item => <Button key={item.company.id} variant="outline" className="h-auto justify-between py-3 text-left" onClick={() => company.switchCompany(item.company.id)} disabled={company.switching}><span><span className="block font-semibold">{item.company.companyName}</span><span className="text-xs text-muted-foreground">{item.membership.role}</span></span><span>{i18n.language.startsWith("es") ? "Abrir" : "Open"}</span></Button>)}</div> : <><p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">{i18n.language.startsWith("es") ? "No hay empresas disponibles para esta cuenta." : "No companies are available for this account."}</p><Button onClick={() => navigate("/mover/onboarding")}>{i18n.language.startsWith("es") ? "Crear Mover" : "Create Mover"}</Button></>}
  </section>;
  const role = company.active.membership.role;
  const isOperative = role === "operative";
  if (role && !partnerPathAllowed(role, location)) return <Redirect to={partnerLanding(role)} />;
  const workspaceKey = JSON.stringify([company.active.company.id, company.active.membership.id, company.active.membership.role, company.active.membership.status]);
  return <>{company.switchError && <p role="alert" className="mb-4 rounded-md border border-destructive p-4">{i18n.language.startsWith("es") ? "No se pudo cambiar la empresa. Comprueba la empresa activa e inténtalo de nuevo." : "Could not change company. Check the active company and try again."}</p>}<PartnerWorkGuard key={workspaceKey}><DashboardSection>{isOperative ? <Switch>
      <Route path="/mover/dashboard/my-jobs/:id" component={OperationalJobs} />
      <Route path="/mover/dashboard/my-jobs" component={OperationalJobs} />
      <Route path="/mover/dashboard/my-profile" component={OperationalProfile} />
      <Route><Redirect to={partnerLanding(role)} /></Route>
    </Switch> : <Switch>
    <Route path="/mover/dashboard" component={MoverOverview} />
    <Route path="/mover/dashboard/profile" component={MoverProfile} />
    <Route path="/mover/dashboard/company" component={MoverCompany} />
    <Route path="/mover/dashboard/documents" component={MoverDocuments} />
     <Route path="/mover/dashboard/jobs/:serviceId" component={MoverJobs} />
    <Route path="/mover/dashboard/jobs" component={MoverJobs} />
    <Route path="/mover/dashboard/quotes" component={MoverQuotesPage} />
    <Route path="/mover/dashboard/fleet" component={MoverFleet} />
    <Route path="/mover/dashboard/drivers"><MoverDrivers /></Route>
    <Route path="/mover/dashboard/calendar"><MoverCalendar /></Route>
    <Route component={NotFound} />
  </Switch>}</DashboardSection></PartnerWorkGuard></>;
}

function ActivePageTracker() {
  const { i18n } = useTranslation();
  usePageTracking(i18n.language);
  return null;
}
function PageTracker() {
  const [location] = useLocation();
  return location.startsWith("/quote-access") || location.startsWith("/pay/toku/") || location === "/encuesta" || location === "/admin-invitation" || location.startsWith("/sign-in") || location.startsWith("/sign-up") || location.startsWith("/auth/continue") ? null : <ActivePageTracker />;
}

function ConditionalAnalytics() {
  const [location] = useLocation();
  // Never fire analytics on the password-reset page — the URL may still
  // contain the reset token when third-party scripts initialise.
  if (location.startsWith('/reset-password') || location.startsWith('/quote-access') || location.startsWith('/pay/toku/') || location === '/encuesta' || location === '/admin-invitation' || location.startsWith('/sign-in') || location.startsWith('/sign-up') || location.startsWith('/auth/continue')) return null;
  return <AnalyticsScripts />;
}

function App() {
  // The bearer token exists only in the URL fragment. Keep this public flow
  // outside auth, session telemetry and third-party analytics initialization.
  if (typeof window !== "undefined" && window.location.pathname === "/encuesta") {
    return <Suspense fallback={<RouteFallback />}><PublicServiceSurvey /></Suspense>;
  }
  return (
    <ClerkShell>
      <SessionRecoveryBoundary>
      <SessionQueries>
        <TooltipProvider>
          <Toaster />
          <QuoteLimitRecovery />
          <PublicArrivalCapture />
          <ConditionalAnalytics />
          <PageTracker />
          <IdentityGate>
            <PartnerCompanyProvider><Router /></PartnerCompanyProvider>
            <MobileBottomNav />
          </IdentityGate>
        </TooltipProvider>
      </SessionQueries>
      </SessionRecoveryBoundary>
    </ClerkShell>
  );
}

export default App;
