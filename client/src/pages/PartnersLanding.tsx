import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useTranslation } from "react-i18next";
import { useLocation } from "wouter";
import { TrendingUp, ShieldCheck, Smartphone, ArrowRight, Truck, UserRound } from "lucide-react";
import { motion } from "framer-motion";
import { useAuth } from "@/hooks/useAuth";
import { useEffect } from "react";
import { SEO } from "@/components/SEO";

export default function PartnersLanding() {
  const { t, i18n } = useTranslation();
  const isSpanish = i18n.language === 'es';
  const [_, setLocation] = useLocation();
  const { user, isAuthenticated } = useAuth();

  useEffect(() => {
    if (isAuthenticated && user) {
      const roles = user.roles?.filter(role => role.isActive !== false).map(role => role.role) || [];
      if (roles.includes("mover")) {
        setLocation('/mover/dashboard');
      } else if (roles.includes("admin")) {
        setLocation('/admin/dashboard');
      }
    }
  }, [isAuthenticated, user, setLocation]);

  const openPartnerAuth = (path: "/sign-in" | "/sign-up") => {
    sessionStorage.setItem("launch_return_to", "/mover/onboarding");
    setLocation(path);
  };

  return (
    <div className="min-h-screen bg-white font-sans">
      <SEO
        title={isSpanish ? "Únete como Mover" : "Join as a Mover"}
        description={isSpanish 
          ? "Trabaja con U-Storage Go. Recibe trabajos de mudanza, aumenta tus ingresos y haz crecer tu negocio."
          : "Work with U-Storage Go. Receive moving jobs, increase your income, and grow your business."}
      />
      <Navbar />
      
      {/* Hero Section */}
      <section className="relative py-20 lg:py-32 overflow-hidden bg-[#160B1E]">
        <div className="absolute inset-0">
          <img
            src="/brand/brand-movers-team.webp"
            alt=""
            aria-hidden="true"
            loading="eager"
            decoding="async"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-[#160B1E]/75 via-[#2A123B]/50 to-[#160B1E]/85" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#160B1E]/70 via-transparent to-transparent" />
        </div>
        <div className="container px-4 md:px-6 relative z-10">
          <div className="grid lg:grid-cols-2 gap-12 items-center">
            <div className="space-y-8 text-center lg:text-left">
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.5 }}
              >
                <div className="inline-flex items-center justify-center lg:justify-start rounded-full bg-white/10 backdrop-blur-sm border border-white/20 px-4 py-2 text-sm font-medium text-white mb-6">
                  <Truck className="mr-2 h-4 w-4 text-go-orange" /> {t('partners.hero.badge')}
                </div>
                <h1 className="text-4xl lg:text-6xl font-display font-bold text-white leading-[1.1] tracking-tight mb-6">
                  {t('partners.hero.title')}
                </h1>
                <p className="text-xl text-white/70 max-w-xl mx-auto lg:mx-0 leading-relaxed">
                  {t('partners.hero.subtitle')}
                </p>
              </motion.div>

              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.3 }}
                className="flex flex-col sm:flex-row gap-4 justify-center lg:justify-start"
              >
                <div className="flex flex-col gap-2 w-full sm:w-auto">
                   <Button size="lg" className="bg-go-orange hover:bg-go-orange/85 text-go-ink font-bold text-lg px-8 h-14 w-full sm:w-auto" onClick={() => setLocation('/mover/onboarding')} data-testid="button-become-partner">
                    {t('partners.hero.cta')} <ArrowRight className="ml-2 h-5 w-5" />
                  </Button>
                   <p className="text-xs text-white/60 text-center sm:text-left ml-1">{t('partners.cta.title')}</p>
                </div>
              </motion.div>
              
              {/* Trust Badges */}
               <motion.div 
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.4 }}
                className="flex flex-wrap justify-center lg:justify-start gap-6 pt-4"
              >
                <div className="flex items-center gap-2 text-white/90 font-medium">
                  <TrendingUp className="h-5 w-5 text-go-orange" />
                  <span>{t('partners.benefits.1.title')}</span>
                </div>
                <div className="flex items-center gap-2 text-white/90 font-medium">
                  <ShieldCheck className="h-5 w-5 text-go-orange" />
                  <span>{t('partners.benefits.3.title')}</span>
                </div>
              </motion.div>
            </div>

            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.6, delay: 0.2 }}
              className="relative"
              id="auth-card"
            >
              <div className="rounded-2xl border border-white/20 bg-[#fbf9f6] p-7 shadow-2xl md:p-9">
                <div className="mb-7 grid h-12 w-12 place-items-center rounded-xl bg-[#f4eff7] text-[#4e2069]">
                  <UserRound className="h-6 w-6" />
                </div>
                <h2 className="text-2xl font-bold text-[#24152e]">
                  {t('partners.login.welcome', { defaultValue: 'Grow your moving business with us.' })}
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[#6d6075]">
                  {t('partners.login.subtitle', { defaultValue: 'Sign in or create an account to complete your verified Mover application.' })}
                </p>
                <div className="mt-7 grid gap-3">
                  <Button className="h-12 bg-go-orange font-bold text-go-ink hover:bg-go-orange/85" onClick={() => openPartnerAuth("/sign-up")}>
                    {t('partners.signup.button', { defaultValue: 'Create an account' })}
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Button>
                  <Button variant="outline" className="h-12 border-[#d9d0df] text-[#4e2069]" onClick={() => openPartnerAuth("/sign-in")}>
                    {t('login.tabLogin', { defaultValue: 'Sign in' })}
                  </Button>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Benefits Section */}
      <section className="py-20 bg-slate-50">
        <div className="container px-4 md:px-6">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <h2 className="text-3xl md:text-4xl font-display font-bold text-go-ink mb-4">
              {t('partners.benefits.title')}
            </h2>
            <p className="text-slate-600 text-lg">
              {t('partners.benefits.subtitle')}
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            <Card className="border-none shadow-md">
              <CardContent className="pt-6">
                <div className="w-14 h-14 rounded-full bg-[#F8D9BF]/30 flex items-center justify-center mb-6">
                  <TrendingUp className="h-7 w-7 text-go-purple" />
                </div>
                <h3 className="text-xl font-bold text-go-ink mb-3">{t('partners.benefits.1.title')}</h3>
                <p className="text-slate-600">{t('partners.benefits.1.desc')}</p>
              </CardContent>
            </Card>

            <Card className="border-none shadow-md">
              <CardContent className="pt-6">
                <div className="w-14 h-14 rounded-full bg-[#F8D9BF]/30 flex items-center justify-center mb-6">
                  <Smartphone className="h-7 w-7 text-go-purple" />
                </div>
                <h3 className="text-xl font-bold text-go-ink mb-3">{t('partners.benefits.2.title')}</h3>
                <p className="text-slate-600">{t('partners.benefits.2.desc')}</p>
              </CardContent>
            </Card>

            <Card className="border-none shadow-md">
              <CardContent className="pt-6">
                <div className="w-14 h-14 rounded-full bg-[#F8D9BF]/30 flex items-center justify-center mb-6">
                  <ShieldCheck className="h-7 w-7 text-go-purple" />
                </div>
                <h3 className="text-xl font-bold text-go-ink mb-3">{t('partners.benefits.3.title')}</h3>
                <p className="text-slate-600">{t('partners.benefits.3.desc')}</p>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-20 bg-go-purple text-white">
        <div className="container px-4 md:px-6 text-center">
          <h2 className="text-3xl md:text-4xl font-display font-bold mb-6">
            {t('partners.cta.title')}
          </h2>
          <p className="text-xl text-white/80 max-w-2xl mx-auto mb-10">
            {t('partners.cta.subtitle')}
          </p>
          <Button size="lg" className="bg-go-orange hover:bg-go-orange/85 text-go-ink font-bold text-lg px-10 h-14" onClick={() => setLocation('/mover/onboarding')} data-testid="button-cta-become-partner">
            {t('partners.hero.cta')}
          </Button>
        </div>
      </section>
      
      <Footer />
    </div>
  );
}
