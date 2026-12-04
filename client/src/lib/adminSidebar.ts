import { 
  LayoutDashboard, 
  Users, 
  FileText, 
  Settings, 
  DollarSign, 
  Activity, 
  Mail, 
  Database, 
  Bot, 
  BarChart3,
  Star,
  Package,
  Search,
  BookOpen,
  CreditCard,
  Warehouse,
  SlidersHorizontal,
  ClipboardList,
  Truck,
  UserRoundPlus,
  CalendarClock,
  Link2,
  MessageSquare,
  ClipboardCheck,
} from "lucide-react";

export interface SidebarLink {
  href: string;
  label: string;
  labelEs: string;
  icon: any;
  badgeKey?: string;
  permission?: string;
  relatedPermissions?: string[];
}

export const adminSidebarLinks: SidebarLink[] = [
  { href: "/admin/dashboard", label: "Overview", labelEs: "Resumen", icon: LayoutDashboard, permission: "module:dashboard" },
  { href: "/admin/dashboard/analytics", label: "Analytics", labelEs: "Analíticas", icon: BarChart3, permission: "module:analytics" },
  { href: "/admin/dashboard/commercial-overview", label: "Commercial overview", labelEs: "Resumen comercial", icon: BarChart3, permission: "module:quotes" },
  { href: "/admin/dashboard/assisted-sales", label: "Assisted sales", labelEs: "Venta asistida", icon: UserRoundPlus, permission: "module:quotes" },
  { href: "/admin/dashboard/quotes", label: "Quotes", labelEs: "Cotizaciones", icon: FileText, permission: "module:quotes" },
  { href: "/admin/dashboard/quote-stages", label: "Quote stages", labelEs: "Etapas de cotización", icon: CalendarClock, permission: "module:quotes" },
  { href: "/admin/dashboard/ratings", label: "Ratings", labelEs: "Calificaciones", icon: Star, permission: "module:ratings" },
  { href: "/admin/dashboard/activity", label: "Activity", labelEs: "Actividad", icon: Activity, permission: "module:activity" },
  { href: "/admin/dashboard/communications", label: "Communications", labelEs: "Comunicaciones", icon: Mail, permission: "module:communications", relatedPermissions: ["module:communications_content"] },
  { href: "/admin/dashboard/communication-settings", label: "Communications", labelEs: "Comunicaciones", icon: Settings, permission: "module:communication_settings" },
  { href: "/admin/dashboard/inbox", label: "Unified inbox", labelEs: "Bandeja unificada", icon: Mail, permission: "module:communications_inbox", relatedPermissions: ["module:communications"] },
  { href: "/admin/dashboard/whatsapp-inbox/legacy", label: "WhatsApp Inbox", labelEs: "Bandeja WhatsApp", icon: MessageSquare, permission: "module:whatsapp", badgeKey: "whatsappUnread" },
  { href: "/admin/dashboard/ai-agent", label: "Clara", labelEs: "Clara", icon: Bot, permission: "module:ai_agent" },
  { href: "/admin/dashboard/inventory", label: "Inventory", labelEs: "Inventario", icon: Package, permission: "module:inventory" },
  { href: "/admin/dashboard/pricing", label: "Pricing", labelEs: "Precios", icon: DollarSign, permission: "module:pricing" },
  { href: "/admin/dashboard/ustorage", label: "U-Storage Branches", labelEs: "Sucursales U-Storage", icon: Warehouse, permission: "module:ustorage" },
  { href: "/admin/dashboard/services", label: "Services", labelEs: "Servicios", icon: ClipboardList, permission: "capability:services:read" },
  { href: "/admin/dashboard/service-overview", label: "Overview", labelEs: "Resumen", icon: BarChart3, permission: "capability:services:read" },
  { href: "/admin/dashboard/service-stages", label: "Service stages", labelEs: "Etapas del servicio", icon: ClipboardList, permission: "capability:services:read" },
  { href: "/admin/dashboard/service-surveys", label: "Service surveys", labelEs: "Encuestas", icon: ClipboardCheck, permission: "action:ratings:manage" },
  { href: "/admin/dashboard/partner-documents", label: "Mover documents", labelEs: "Documentos de Movers", icon: FileText, permission: "module:companies" },
  { href: "/admin/dashboard/partners", label: "Movers", labelEs: "Movers", icon: Truck, permission: "module:companies" },
  { href: "/admin/dashboard/payments", label: "Payments · Stripe + Toku", labelEs: "Pagos · Stripe + Toku", icon: CreditCard, permission: "module:payments" },
  { href: "/admin/dashboard/ancillary-services", label: "Add-on services", labelEs: "Servicios adicionales", icon: Package, permission: "module:settings" },
  { href: "/admin/dashboard/database", label: "Database", labelEs: "Base de Datos", icon: Database, permission: "module:database" },
  { href: "/admin/dashboard/seo-marketing", label: "SEO & Marketing", labelEs: "SEO y Marketing", icon: Search, permission: "module:marketing" },
  { href: "/admin/dashboard/website-analytics", label: "Website analytics", labelEs: "Analítica del sitio", icon: BarChart3, permission: "module:marketing" },
  { href: "/admin/dashboard/campaign-links", label: "Campaign links", labelEs: "Enlaces de campaña", icon: Link2, permission: "module:marketing" },
  { href: "/admin/dashboard/blog", label: "Blog", labelEs: "Blog", icon: BookOpen, permission: "module:marketing" },
  { href: "/admin/dashboard/usuarios", label: "Companies & Users", labelEs: "Empresas y usuarios", icon: Users, permission: "module:users", relatedPermissions: ["module:companies"] },
  { href: "/admin/dashboard/roles", label: "Roles & visibility", labelEs: "Roles y visibilidad", icon: SlidersHorizontal, permission: "module:role_management" },
  { href: "/admin/dashboard/settings", label: "Settings", labelEs: "Configuración", icon: Settings, permission: "module:settings" },
  { href: "/admin/dashboard/claude-connections", label: "My Claude connection", labelEs: "Mi conexión Claude", icon: Link2 },
];

export function getAdminSidebarLinks(lang: string) {
  return adminSidebarLinks.map(link => ({
    href: link.href,
    label: lang.startsWith('es') ? link.labelEs : link.label,
    icon: link.icon,
    badgeKey: link.badgeKey,
    permission: link.permission,
    relatedPermissions: link.relatedPermissions,
  }));
}
