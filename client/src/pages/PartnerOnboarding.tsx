import { useEffect, useState } from "react";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { useTranslation } from "react-i18next";
import { useClerk } from "@clerk/react";
import { clerkAuthAppearance } from "@/components/clerkAppearance";
import { useLocation } from "wouter";
import { ArrowRight, ArrowLeft, Building2, Truck, MapPin, Phone, UserPlus, Check } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { IdentityAccessStatus } from "@/components/IdentityAccessStatus";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { useQueryClient } from "@tanstack/react-query";

const MOVE_TYPES = [
  { id: "local", labelKey: "onboarding.moveTypes.local" },
  { id: "commercial", labelKey: "onboarding.moveTypes.commercial" },
  { id: "residential", labelKey: "onboarding.moveTypes.residential" },
  { id: "packing", labelKey: "onboarding.moveTypes.packing" },
  { id: "storage", labelKey: "onboarding.moveTypes.storage" },
  { id: "specialItems", labelKey: "onboarding.moveTypes.specialItems" },
  { id: "international", labelKey: "onboarding.moveTypes.international" },
];

const VEHICLE_TYPES = [
  { id: "van", labelKey: "onboarding.vehicleTypes.van" },
  { id: "smallTruck", labelKey: "onboarding.vehicleTypes.smallTruck" },
  { id: "mediumTruck", labelKey: "onboarding.vehicleTypes.mediumTruck" },
  { id: "largeTruck", labelKey: "onboarding.vehicleTypes.largeTruck" },
  { id: "trailer", labelKey: "onboarding.vehicleTypes.trailer" },
  { id: "motorcycle", labelKey: "onboarding.vehicleTypes.motorcycle" },
];

const STEPS = [
  { id: 1, icon: Building2, titleKey: "onboarding.steps.company" },
  { id: 2, icon: Truck, titleKey: "onboarding.steps.fleet" },
  { id: 3, icon: MapPin, titleKey: "onboarding.steps.areas" },
  { id: 4, icon: Phone, titleKey: "onboarding.steps.contact" },
  { id: 5, icon: UserPlus, titleKey: "onboarding.steps.account" },
];

export default function PartnerOnboarding() {
  const { t, i18n } = useTranslation();
  const clerk = useClerk();
  const [_, setLocation] = useLocation();
  const { toast } = useToast();
  const { user, isAuthenticated, isLoading: authLoading, clerkSignedIn, identityError } = useAuth();
  const identity = useCurrentIdentity();
  const queryClient = useQueryClient();
  // Retain the key across uncertain failures/remounts; a new completed
  // application starts a separate, intentional creation.
  const [newRequestId] = useState(() => crypto.randomUUID());
  useEffect(() => {
    if (isAuthenticated && sessionStorage.getItem("launch_return_to") === "/mover/onboarding") {
      sessionStorage.removeItem("launch_return_to");
    }
  }, [isAuthenticated]);
  
  const [currentStep, setCurrentStep] = useState(1);
  const [loading, setLoading] = useState(false);
  
  const [formData, setFormData] = useState({
    companyName: "",
    description: "",
    yearsInBusiness: "",
    taxId: "",
    fleetSize: "",
    crewSize: "",
    moveTypes: [] as string[],
    vehicleTypes: [] as string[],
    serviceAreas: "",
    operatingHours: "",
    contactPhone: "",
    businessEmail: "",
    website: "",
  });

  const updateField = (field: string, value: string | string[]) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const toggleArrayItem = (field: string, item: string) => {
    const current = formData[field as keyof typeof formData] as string[];
    if (current.includes(item)) {
      updateField(field, current.filter(i => i !== item));
    } else {
      updateField(field, [...current, item]);
    }
  };

  const progress = (currentStep / STEPS.length) * 100;

  const canProceed = () => {
    switch (currentStep) {
      case 1:
        return !!formData.companyName.trim() && formData.companyName.trim().length <= 200;
      case 2:
      case 3:
      case 4:
        return true;
      case 5:
        return true;
      default:
        return true;
    }
  };

  const handleSubmit = async () => {
    if (loading || !formData.companyName.trim() || formData.companyName.trim().length > 200) {
      setCurrentStep(1);
      return;
    }
    
    setLoading(true);
    try {
      const key = `mover-creation:${user!.id}`;
      const requestId = sessionStorage.getItem(key) || newRequestId;
      sessionStorage.setItem(key, requestId);
      const response = await fetch('/api/auth/partner-register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept-Language': i18n.language },
        credentials: "include",
        body: JSON.stringify({
          requestId,
          profile: {
            companyName: formData.companyName,
            description: formData.description,
            yearsInBusiness: formData.yearsInBusiness ? parseInt(formData.yearsInBusiness) : null,
            fleetSize: formData.fleetSize ? parseInt(formData.fleetSize) : null,
            crewSize: formData.crewSize ? parseInt(formData.crewSize) : null,
            moveTypes: formData.moveTypes,
            vehicleTypes: formData.vehicleTypes,
            serviceAreas: formData.serviceAreas.split(',').map(s => s.trim()),
            operatingHours: formData.operatingHours,
            contactPhone: formData.contactPhone,
            businessEmail: formData.businessEmail || user?.email || "",
            website: formData.website,
            taxId: formData.taxId,
          }
        }),
      });
      
      const data = await response.json();
      
      if (!response.ok) {
        if (data.code === "STAFF_SIGNUP_REQUIRED") {
          toast({
            title: t('common.error'),
            description: data.message,
            variant: "destructive",
          });
          // Modal keeps the complete application and current step in place.
          clerk.openUserProfile({ appearance: clerkAuthAppearance });
          return;
        }
        throw new Error(data.message || t('login.error.registration'));
      }

      toast({
        title: t('common.success'),
        description: t('onboarding.success'),
      });
      
      await queryClient.invalidateQueries({ queryKey: identity.queryKey });
      await queryClient.invalidateQueries({ queryKey: ["partner-companies"] });
      sessionStorage.removeItem(`mover-creation:${user?.id || "account"}`);
      setLocation(`/mover/dashboard?partnerCompany=${encodeURIComponent(data.companyId)}`);
    } catch (error: any) {
      toast({
        title: t('common.error'),
        description: error.message,
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const renderStep = () => {
    switch (currentStep) {
      case 1:
        return (
          <div className="space-y-5">
            <div className="text-center mb-6">
              <h3 className="text-xl font-bold text-[#1A1A1A]">{t('onboarding.company.title')}</h3>
              <p className="text-slate-500 text-sm">{t('onboarding.company.subtitle')}</p>
            </div>
            
            <div className="space-y-2">
              <Label htmlFor="companyName">{t('onboarding.company.name')} *</Label>
              <Input 
                id="companyName"
                required
                maxLength={200}
                aria-describedby="company-name-help"
                value={formData.companyName}
                onChange={(e) => updateField('companyName', e.target.value)}
                placeholder={t('onboarding.company.namePlaceholder')}
                className="h-11"
                data-testid="input-company-name"
              />
              <p id="company-name-help" className="text-xs text-muted-foreground">{i18n.language.startsWith("es") ? "Nombre de tu Mover (obligatorio). Al confirmar crearás una empresa nueva, no te unirás a una existente." : "Mover company name (required). Confirming creates a new company; it does not join an existing business."}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">{t('onboarding.company.description')}</Label>
              <Textarea 
                id="description"
                value={formData.description}
                onChange={(e) => updateField('description', e.target.value)}
                placeholder={t('onboarding.company.descriptionPlaceholder')}
                rows={3}
                data-testid="input-company-description"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="yearsInBusiness">{t('onboarding.company.years')}</Label>
                <Input 
                  id="yearsInBusiness"
                  type="number"
                  min="0"
                  value={formData.yearsInBusiness}
                  onChange={(e) => updateField('yearsInBusiness', e.target.value)}
                  placeholder="5"
                  className="h-11"
                  data-testid="input-years-business"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="taxId">{t('onboarding.company.taxId')}</Label>
                <Input 
                  id="taxId"
                  value={formData.taxId}
                  onChange={(e) => updateField('taxId', e.target.value)}
                  placeholder="ABC123456XYZ"
                  className="h-11"
                  data-testid="input-tax-id"
                />
              </div>
            </div>
          </div>
        );

      case 2:
        return (
          <div className="space-y-5">
            <div className="text-center mb-6">
              <h3 className="text-xl font-bold text-[#1A1A1A]">{t('onboarding.fleet.title')}</h3>
              <p className="text-slate-500 text-sm">{t('onboarding.fleet.subtitle')}</p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="fleetSize">{t('onboarding.fleet.size')}</Label>
                <Input 
                  id="fleetSize"
                  type="number"
                  min="1"
                  value={formData.fleetSize}
                  onChange={(e) => updateField('fleetSize', e.target.value)}
                  placeholder="3"
                  className="h-11"
                  data-testid="input-fleet-size"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="crewSize">{t('onboarding.fleet.crew')}</Label>
                <Input 
                  id="crewSize"
                  type="number"
                  min="1"
                  value={formData.crewSize}
                  onChange={(e) => updateField('crewSize', e.target.value)}
                  placeholder="8"
                  className="h-11"
                  data-testid="input-crew-size"
                />
              </div>
            </div>

            <div className="space-y-3">
              <Label>{t('onboarding.fleet.vehicleTypes')}</Label>
              <div className="grid grid-cols-2 gap-2">
                {VEHICLE_TYPES.map((type) => (
                  <div key={type.id} className="flex items-center space-x-2">
                    <Checkbox 
                      id={`vehicle-${type.id}`}
                      checked={formData.vehicleTypes.includes(type.id)}
                      onCheckedChange={() => toggleArrayItem('vehicleTypes', type.id)}
                      data-testid={`checkbox-vehicle-${type.id}`}
                    />
                    <label htmlFor={`vehicle-${type.id}`} className="text-sm cursor-pointer">
                      {t(type.labelKey)}
                    </label>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <Label>{t('onboarding.fleet.moveTypes')}</Label>
              <div className="grid grid-cols-2 gap-2">
                {MOVE_TYPES.map((type) => (
                  <div key={type.id} className="flex items-center space-x-2">
                    <Checkbox 
                      id={`move-${type.id}`}
                      checked={formData.moveTypes.includes(type.id)}
                      onCheckedChange={() => toggleArrayItem('moveTypes', type.id)}
                      data-testid={`checkbox-move-${type.id}`}
                    />
                    <label htmlFor={`move-${type.id}`} className="text-sm cursor-pointer">
                      {t(type.labelKey)}
                    </label>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );

      case 3:
        return (
          <div className="space-y-5">
            <div className="text-center mb-6">
              <h3 className="text-xl font-bold text-[#1A1A1A]">{t('onboarding.areas.title')}</h3>
              <p className="text-slate-500 text-sm">{t('onboarding.areas.subtitle')}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="serviceAreas">{t('onboarding.areas.coverage')}</Label>
              <Textarea 
                id="serviceAreas"
                value={formData.serviceAreas}
                onChange={(e) => updateField('serviceAreas', e.target.value)}
                placeholder={t('onboarding.areas.placeholder')}
                rows={4}
                data-testid="input-service-areas"
              />
              <p className="text-xs text-slate-400">{t('onboarding.areas.hint')}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="operatingHours">{t('onboarding.areas.hours')}</Label>
              <Input 
                id="operatingHours"
                value={formData.operatingHours}
                onChange={(e) => updateField('operatingHours', e.target.value)}
                placeholder={t('onboarding.areas.hoursPlaceholder')}
                className="h-11"
                data-testid="input-hours"
              />
            </div>
          </div>
        );

      case 4:
        return (
          <div className="space-y-5">
            <div className="text-center mb-6">
              <h3 className="text-xl font-bold text-[#1A1A1A]">{t('onboarding.contact.title')}</h3>
              <p className="text-slate-500 text-sm">{t('onboarding.contact.subtitle')}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="contactPhone">{t('onboarding.contact.phone')}</Label>
              <Input 
                id="contactPhone"
                type="tel"
                value={formData.contactPhone}
                onChange={(e) => updateField('contactPhone', e.target.value)}
                placeholder="+52 55 1234 5678"
                className="h-11"
                data-testid="input-phone"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="businessEmail">{t('onboarding.contact.email')}</Label>
              <Input 
                id="businessEmail"
                type="email"
                value={formData.businessEmail}
                onChange={(e) => updateField('businessEmail', e.target.value)}
                placeholder="contacto@tuempresa.com"
                className="h-11"
                data-testid="input-business-email"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="website">{t('onboarding.contact.website')}</Label>
              <Input 
                id="website"
                type="url"
                value={formData.website}
                onChange={(e) => updateField('website', e.target.value)}
                placeholder="https://www.tuempresa.com"
                className="h-11"
                data-testid="input-website"
              />
            </div>
          </div>
        );

      case 5:
        return (
          <div className="space-y-5">
            <div className="text-center mb-6">
              <h3 className="text-xl font-bold text-[#24152e]">
                {t('onboarding.account.title', { defaultValue: 'Your Mover application' })}
              </h3>
              <p className="text-slate-500 text-sm">
                {t('onboarding.account.subtitle', { defaultValue: 'Review the signed-in profile connected to this application.' })}
              </p>
            </div>
            <div className="rounded-xl border border-[#e5dce9] bg-[#f4eff7] p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#6d6075]">
                {t('onboarding.account.signedInAs', { defaultValue: 'Signed in as' })}
              </p>
              <p className="mt-1 font-semibold text-[#24152e]">{user?.fullName || user?.email}</p>
              <p className="text-sm text-[#6d6075]">{user?.email}</p>
            </div>
            <p className="text-sm leading-relaxed text-slate-600">
              {t('onboarding.account.verifiedNote', { defaultValue: 'Your account email has been verified by U-Storage Go. We will attach this application to your signed-in profile.' })}
            </p>
          </div>
        );
    }
  };

  if (authLoading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--usg-paper)]">
        <div className="w-full max-w-sm space-y-3 p-6">
          <div className="h-5 w-40 animate-pulse rounded bg-[#eee5f0]" />
          <div className="h-12 animate-pulse rounded-xl bg-[#eee5f0]" />
          <div className="h-12 animate-pulse rounded-xl bg-[#eee5f0]" />
        </div>
      </div>
    );
  }

  if (clerkSignedIn && identityError) {
    return <IdentityAccessStatus />;
  }
  if (user?.partnerProfileSuspended) return <div role="alert" className="p-8">{i18n.language.startsWith("es") ? "El acceso de Socio está suspendido. Contacta a soporte." : "Socio access is suspended. Contact support."}</div>;

  if (!isAuthenticated) {
    const openAuth = (path: "/sign-in" | "/sign-up") => {
      sessionStorage.setItem("launch_return_to", "/mover/onboarding");
      setLocation(path);
    };
    return (
      <div className="min-h-[100dvh] bg-[var(--usg-paper)] font-sans">
        <Navbar />
        <main className="mx-auto flex min-h-[65vh] max-w-2xl flex-col items-center justify-center px-5 py-16 text-center">
          <div className="mb-5 grid h-14 w-14 place-items-center rounded-2xl bg-[#f4eff7] text-[#4e2069]">
            <UserPlus className="h-7 w-7" />
          </div>
          <p className="workspace-kicker">{t('onboarding.account.partnerAccess', { defaultValue: 'PARTNER APPLICATION' })}</p>
          <h1 className="mt-3 text-3xl font-bold text-[#24152e] sm:text-4xl">
            {t('onboarding.account.signInFirst', { defaultValue: 'Start with your U-Storage Go account.' })}
          </h1>
          <p className="mt-4 max-w-lg text-[#6d6075]">
            {t('onboarding.account.signInDescription', { defaultValue: 'Sign in or create an account to submit a Mover application. Your verified profile will be attached automatically.' })}
          </p>
          <div className="mt-8 flex w-full max-w-sm flex-col gap-3 sm:flex-row">
            <Button className="h-12 flex-1 bg-[#4e2069] text-white hover:bg-[#3f1957]" onClick={() => openAuth("/sign-up")}>
              {t('onboarding.account.createAccount', { defaultValue: 'Create account' })}
            </Button>
            <Button variant="outline" className="h-12 flex-1 border-[#d9d0df] text-[#4e2069]" onClick={() => openAuth("/sign-in")}>
              {t('login.tabLogin', { defaultValue: 'Sign in' })}
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-[#F8D9BF]/30 font-sans">
      <Navbar />
      
      <section className="py-12 lg:py-20">
        <div className="container px-4 md:px-6 max-w-3xl mx-auto">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.5 }}
          >
            <div className="text-center mb-8">
              <h1 className="text-3xl lg:text-4xl font-display font-bold text-[#1A1A1A] mb-3">
                {t('onboarding.title')}
              </h1>
              <p className="text-slate-600">{t('onboarding.subtitle')}</p>
            </div>

            <div className="mb-8">
              <div className="flex justify-between items-center mb-2">
                {STEPS.map((step) => (
                  <div 
                    key={step.id} 
                    className={`flex flex-col items-center ${currentStep >= step.id ? 'text-[#1A1A1A]' : 'text-slate-300'}`}
                  >
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center mb-1 transition-all ${
                      currentStep > step.id 
                        ? 'bg-green-500 text-white' 
                        : currentStep === step.id 
                          ? 'bg-[#1A1A1A] text-white' 
                          : 'bg-slate-200 text-slate-400'
                    }`}>
                      {currentStep > step.id ? (
                        <Check className="h-5 w-5" />
                      ) : (
                        <step.icon className="h-5 w-5" />
                      )}
                    </div>
                    <span className="text-xs font-medium hidden sm:block">{t(step.titleKey)}</span>
                  </div>
                ))}
              </div>
              <Progress value={progress} className="h-2" />
            </div>

            <Card className="border-none shadow-xl">
              <CardContent className="p-6 md:p-8">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentStep}
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.3 }}
                  >
                    {renderStep()}
                  </motion.div>
                </AnimatePresence>

                <div className="flex justify-between mt-8 pt-6 border-t border-slate-100">
                  <Button
                    variant="outline"
                    onClick={() => setCurrentStep(prev => prev - 1)}
                    disabled={currentStep === 1}
                    className="gap-2"
                    data-testid="button-back"
                  >
                    <ArrowLeft className="h-4 w-4" /> {t('onboarding.back')}
                  </Button>
                  
                  {currentStep < STEPS.length ? (
                    <Button
                      onClick={() => setCurrentStep(prev => prev + 1)}
                      disabled={!canProceed()}
                      className="bg-[#1A1A1A] hover:bg-[#1A1A1A]/90 gap-2"
                      data-testid="button-next"
                    >
                      {t('onboarding.next')} <ArrowRight className="h-4 w-4" />
                    </Button>
                  ) : (
                    <Button
                      onClick={handleSubmit}
                      disabled={!canProceed() || loading}
                      className="bg-[#EF7521] hover:bg-[#3E8A9E] gap-2"
                      data-testid="button-submit"
                    >
                      {loading ? t('common.loading') : i18n.language.startsWith("es") ? "Crear Mover" : "Create Mover"}
                      {!loading && <Check className="h-4 w-4" />}
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>

            <p className="text-center text-sm text-slate-500 mt-6">
              {t('onboarding.loginPrompt')}{' '}
              <a href="/mover" className="text-[#EF7521] hover:underline font-medium">
                {t('onboarding.loginLink')}
              </a>
            </p>
          </motion.div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
