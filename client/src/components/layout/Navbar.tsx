import { Link, useLocation } from "wouter";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Globe, Menu, ChevronDown, User, Truck, Shield, LogOut, UserCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet";
import { useAuth } from "@/hooks/useAuth";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { getDashboardRoles } from "@/lib/dashboardNavigation";

interface UserRole {
  role: string;
}

interface CurrentUser {
  id: string;
  email: string;
  firstName?: string;
  lastName?: string;
  fullName?: string;
  roles?: UserRole[];
}

export function Navbar() {
  const { t, i18n } = useTranslation();
  const [location, setLocation] = useLocation();
  const { user: currentUser, isAuthenticated: isLoggedIn, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const dashboardRoles = getDashboardRoles(currentUser?.roles?.map(r => r.role) || []);
  useEffect(() => { setMobileOpen(false); }, [location]);

  const toggleLanguage = () => {
    const newLang = i18n.language === "en" ? "es" : "en";
    i18n.changeLanguage(newLang);
  };

  const getUserDisplayName = (user: CurrentUser) => {
    if (user.fullName) return user.fullName;
    if (user.firstName && user.lastName) return `${user.firstName} ${user.lastName}`;
    if (user.firstName) return user.firstName;
    return user.email;
  };

  const getUserInitials = (user: CurrentUser) => {
    const name = getUserDisplayName(user);
    const parts = name.split(' ');
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.substring(0, 2).toUpperCase();
  };

  const getRoleLabel = (role: string) => {
    if (role === 'client') return i18n.language === 'es' ? 'Panel Cliente' : 'Client Dashboard';
    if (role === 'mover') return i18n.language === 'es' ? 'Panel Mover' : 'Mover Dashboard';
    return i18n.language === 'es' ? 'Panel Admin' : 'Admin Dashboard';
  };

  const getRoleIcon = (role: string) => {
    if (role === 'client') return UserCircle;
    if (role === 'mover') return Truck;
    return Shield;
  };

  const getRoleDashboardPath = (role: string) => {
    if (role === 'client') return '/dashboard';
    if (role === 'mover') return '/mover/dashboard';
    return '/admin/dashboard';
  };

  const handleLogout = async () => {
    try {
      await logout();
    } catch (error) {
      console.error("Logout failed:", error);
    }
  };

  const navLinkClass = (active: boolean) =>
    cn(
      "rounded-md px-2 py-1 text-sm font-semibold text-foreground transition-colors hover:text-go-purple focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
      active && "text-go-purple underline decoration-go-orange decoration-2 underline-offset-8",
    );

  const NavLinks = () => (
    <>
      <Link href="/" onClick={() => setMobileOpen(false)} className={navLinkClass(location === "/")}>
        {t('nav.home')}
      </Link>
      <Link href="/about" onClick={() => setMobileOpen(false)} className={navLinkClass(location === "/about")}>
        {t('nav.about')}
      </Link>
      <Link href="/blog" onClick={() => setMobileOpen(false)} className={navLinkClass(location === "/blog" || location.startsWith("/blog/"))}>
        Blog
      </Link>
    </>
  );

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/90">
      <div className="container flex h-[72px] min-w-0 items-center justify-between gap-2 px-3 sm:px-4 md:px-6">
        <div className="navbar-brand flex items-center gap-2">
          <Link href="/" className="flex min-w-0 items-center gap-3">
            <img 
              src="/brand/v1/logos/official-color.svg"
              alt="U-Storage Go" 
              className="h-8 w-auto max-w-[min(44vw,12rem)] object-contain"
              data-testid="img-navbar-logo"
            />
          </Link>
        </div>

        {/* Desktop Nav - Links Centered */}
        <nav className="navbar-desktop-links hidden md:flex items-center gap-8">
          <NavLinks />
        </nav>

        {/* Desktop Nav - Actions Right */}
        <div className="navbar-desktop-actions hidden md:flex items-center gap-4 border-l border-neutral-200 pl-6">
          {isLoggedIn && currentUser ? (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="flex items-center gap-2 text-neutral-800 hover:bg-neutral-100 hover:text-neutral-900">
                    <Avatar className="h-8 w-8">
                      <AvatarFallback className="bg-go-purple text-white text-xs">
                        {getUserInitials(currentUser)}
                      </AvatarFallback>
                    </Avatar>
                    <span className="hidden lg:inline max-w-[120px] truncate">{getUserDisplayName(currentUser)}</span>
                    <ChevronDown className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="font-normal">
                    <div className="flex flex-col space-y-1">
                      <p className="text-sm font-medium leading-none">{getUserDisplayName(currentUser)}</p>
                      <p className="text-xs leading-none text-muted-foreground">{currentUser.email}</p>
                    </div>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuLabel className="text-xs text-muted-foreground">
                    {i18n.language === 'es' ? 'Mis Paneles' : 'My Dashboards'}
                  </DropdownMenuLabel>
                  {dashboardRoles.map((role) => {
                    const Icon = getRoleIcon(role);
                    return (
                      <DropdownMenuItem
                        key={role}
                        onSelect={() => setLocation(getRoleDashboardPath(role))}
                        className="cursor-pointer"
                      >
                        <Icon className="mr-2 h-4 w-4" />
                        {getRoleLabel(role)}
                      </DropdownMenuItem>
                    );
                  })}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleLogout} className="cursor-pointer text-red-600">
                    <LogOut className="mr-2 h-4 w-4" />
                    {i18n.language === 'es' ? 'Cerrar Sesión' : 'Log Out'}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : (
            <>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="flex items-center gap-2 text-neutral-800 hover:bg-neutral-100 hover:text-neutral-900">
                    <User className="h-4 w-4" />
                    <span className="hidden lg:inline">{t('nav.login')}</span>
                    <ChevronDown className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onSelect={() => setLocation('/sign-in')} className="cursor-pointer">
                    <UserCircle className="mr-2 h-4 w-4" />
                    {i18n.language === 'es' ? 'Cliente' : 'Client'}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setLocation('/mover')} className="cursor-pointer">
                    <Truck className="mr-2 h-4 w-4" />
                    Mover
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setLocation('/sign-in')} className="cursor-pointer">
                    <Shield className="mr-2 h-4 w-4" />
                    Admin
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}

          <Button variant="ghost" size="icon" onClick={toggleLanguage} className="rounded-full text-neutral-800 hover:bg-neutral-100 hover:text-neutral-900">
            <Globe className="h-4 w-4" />
            <span className="sr-only">Toggle Language</span>
            <span className="text-xs font-medium ml-1">{i18n.language.toUpperCase()}</span>
          </Button>
          
          <Button 
            className="bg-go-orange text-go-ink hover:bg-go-orange/85 font-bold"
            onClick={() => setLocation('/quote')}
          >
            {t('nav.getQuote')}
          </Button>
        </div>

        {/* Mobile Nav */}
        <div className="navbar-mobile-actions flex shrink-0 md:hidden items-center gap-1">
          <Button aria-label={i18n.language.startsWith("es") ? "Cambiar idioma" : "Change language"} variant="ghost" size="icon" onClick={toggleLanguage} className="h-11 min-w-11 shrink-0 rounded-full px-1 text-neutral-800 hover:bg-neutral-100 hover:text-neutral-900">
            <Globe className="h-4 w-4" />
            <span className="text-xs font-medium ml-1">{i18n.language.toUpperCase()}</span>
          </Button>
          
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button aria-label={i18n.language.startsWith("es") ? "Abrir menú" : "Open menu"} variant="ghost" size="icon" className="h-11 w-11 shrink-0 text-neutral-800 hover:bg-neutral-100 hover:text-neutral-900">
                <Menu className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right" className="w-[min(22rem,90vw)] overflow-x-hidden overflow-y-auto overscroll-contain">
              <SheetTitle className="sr-only">{i18n.language.startsWith("es") ? "Navegación" : "Navigation"}</SheetTitle>
              <div className="mt-8 flex min-w-0 flex-col gap-6">
                {isLoggedIn && currentUser && (
                  <div className="flex items-center gap-3 pb-4 border-b">
                    <Avatar className="h-10 w-10">
                      <AvatarFallback className="bg-go-purple text-white">
                        {getUserInitials(currentUser)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="break-words font-medium">{getUserDisplayName(currentUser)}</p>
                      <p className="break-all text-xs text-muted-foreground">{currentUser.email}</p>
                    </div>
                  </div>
                )}
                
                <div className="flex flex-col gap-4">
                  <NavLinks />
                  <div className="h-px bg-border my-2" />
                  
                  {isLoggedIn && currentUser ? (
                    <>
                      <div className="text-sm font-semibold text-muted-foreground px-2">
                        {i18n.language === 'es' ? 'Mis Paneles' : 'My Dashboards'}
                      </div>
                      {dashboardRoles.map((role) => {
                        const Icon = getRoleIcon(role);
                        return (
                          <Button 
                            key={role}
                            variant="ghost" 
                            className="justify-start" 
                            onClick={() => { setMobileOpen(false); setLocation(getRoleDashboardPath(role)); }}
                          >
                            <Icon className="mr-2 h-4 w-4" /> {getRoleLabel(role)}
                          </Button>
                        );
                      })}
                      <div className="h-px bg-border my-2" />
                      <Button 
                        variant="ghost" 
                        className="justify-start text-red-600 hover:text-red-700 hover:bg-red-50" 
                        onClick={() => { setMobileOpen(false); void handleLogout(); }}
                      >
                        <LogOut className="mr-2 h-4 w-4" /> 
                        {i18n.language === 'es' ? 'Cerrar Sesión' : 'Log Out'}
                      </Button>
                    </>
                  ) : (
                    <>
                      <div className="text-sm font-semibold text-muted-foreground px-2">
                        {i18n.language === 'es' ? 'Acceso' : 'Access'}
                      </div>
                      <Button variant="ghost" className="justify-start" onClick={() => { setMobileOpen(false); setLocation('/sign-in'); }}>
                        <UserCircle className="mr-2 h-4 w-4" /> {i18n.language === 'es' ? 'Cliente' : 'Client'}
                      </Button>
                      <Button variant="ghost" className="justify-start" onClick={() => { setMobileOpen(false); setLocation('/mover'); }}>
                        <Truck className="mr-2 h-4 w-4" /> Mover
                      </Button>
                      <Button variant="ghost" className="justify-start" onClick={() => { setMobileOpen(false); setLocation('/sign-in'); }}>
                        <Shield className="mr-2 h-4 w-4" /> Admin
                      </Button>
                    </>
                  )}
                </div>
                <div className="h-px bg-border my-2" />
                <Button className="w-full" onClick={() => { setMobileOpen(false); setLocation('/quote'); }}>
                  {t('nav.getQuote')}
                </Button>
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
