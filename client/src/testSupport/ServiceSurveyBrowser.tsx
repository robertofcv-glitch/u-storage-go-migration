import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router, Link, useLocation } from "wouter";
import i18n from "../lib/i18n";
import { I18nextProvider } from "react-i18next";
import AdminServices, { AdminServiceOverview } from "../pages/admin/AdminServices";
import { ServiceSurveyConfiguration, ServiceSurveyPanel, PublicServiceSurvey } from "../components/services/ServiceSurvey";
import { canSeeAdminLink } from "@shared/adminPageAccess";
import { getAdminSidebarLinks } from "../lib/adminSidebar";
import { groupLinksByWorkspace } from "../lib/workspaceCatalog";
import "../index.css";

void i18n.changeLanguage("es");
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function BrowserRoutes() {
  const [path] = useLocation();
  const links = getAdminSidebarLinks("es");
  const permissions = (() => { try { return JSON.parse(localStorage.getItem("survey-test-permissions") || '["*"]'); } catch { return []; } })();
  const permittedLinks = links.filter(link => canSeeAdminLink(link, permissions));
  const nav = <nav aria-label="Navegación fixture">{groupLinksByWorkspace(permittedLinks, "admin", "es").map(group =>
    <section key={group.key} data-workspace-key={group.key}><h2>{group.label}</h2>{group.links.map(link =>
      <Link key={link.href} href={link.href}>{link.label}</Link>)}</section>)}</nav>;
  if (path === "/encuesta") return <PublicServiceSurvey />;
  if (path === "/admin/dashboard/service-surveys") return <>{nav}<ServiceSurveyConfiguration /></>;
  if (path === "/admin/dashboard/service-overview") return <>{nav}<AdminServiceOverview /></>;
  if (path === "/admin/dashboard/services") return <>{nav}<AdminServices /></>;
  if (path.startsWith("/admin/dashboard/services/")) return <ServiceSurveyPanel serviceId={decodeURIComponent(path.split("/").pop() || "")} lang="es"
    service={{ id: path.split("/").pop(), stage: "service_performed" }} />;
  return <>{nav}<p>Ruta fixture no disponible</p></>;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}><I18nextProvider i18n={i18n}><Router><BrowserRoutes /></Router></I18nextProvider></QueryClientProvider>,
);
