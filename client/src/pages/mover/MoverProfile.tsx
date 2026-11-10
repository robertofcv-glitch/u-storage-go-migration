import { useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { companyProfileSetup } from "@shared/companyProfileSetup";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { usePartnerDetails } from "@/hooks/usePartnerDetails";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { LayoutDashboard, FileText, Car, Building2, Phone, Globe, MapPin, Clock, CheckCircle2, AlertCircle, Pencil, Truck, Users, Loader2, FileCheck, CalendarDays } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { usePartnerCompany } from "@/contexts/PartnerCompanyContext";
import { usePartnerRequest } from "@/hooks/usePartnerRequest";
import { usePartnerFetch } from "@/hooks/usePartnerRequest";
import { OperationalResourceError } from "@/components/mover/OperationalSetupNotice";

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

export default function MoverProfile() {
  const dispatchRequest = usePartnerRequest();
  const fetch = usePartnerFetch();
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [, navigate] = useLocation();
  const search = useSearch();
  const setupSource = new URLSearchParams(search).get("completeSetup") || "";
  const fromTeam = setupSource === "team";
  const returnPage = ({ team: "company", fleet: "fleet", drivers: "drivers", calendar: "calendar", jobs: "jobs" } as Record<string, string>)[setupSource];
  const openedSetup = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const { active, can } = usePartnerCompany();
  const scope = JSON.stringify([active?.company.id, active?.membership.id, active?.membership.role, active?.membership.status,
    [...(active?.permissions || [])].sort()]);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

   const { data: details, isLoading, error: loadError, refetch } = usePartnerDetails();
  const profileData = details?.company;

  const [editForm, setEditForm] = useState({
    companyName: "",
    description: "",
    yearsInBusiness: "",
    taxId: "",
    moveTypes: [] as string[],
    vehicleTypes: [] as string[],
    serviceAreas: "",
    operatingHours: "",
    contactPhone: "",
    businessEmail: "",
    website: "",
    operatingTimezone: "America/Mexico_City",
    serviceCapabilities: [] as string[],
    travelBufferMinutes: "60",
    turnaroundBufferMinutes: "30",
  });
  const blankEditForm = useRef(editForm);
  useEffect(() => {
    setEditDialogOpen(false);
    setEditForm(blankEditForm.current);
    setSaveError("");
    openedSetup.current = false;
  }, [scope]);

  const updateMutation = useMutation({
    mutationFn: async (data: typeof editForm) => {
       const response = await fetch(`/api/partner/company`, {
         method: 'PATCH', credentials: "include",
         headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          companyName: data.companyName || null,
          description: data.description || null,
          yearsInBusiness: data.yearsInBusiness ? parseInt(data.yearsInBusiness) : null,
          taxId: data.taxId || null,
          moveTypes: data.moveTypes,
          vehicleTypes: data.vehicleTypes,
          serviceAreas: data.serviceAreas ? data.serviceAreas.split(',').map(s => s.trim()) : [],
          operatingHours: data.operatingHours || null,
          contactPhone: data.contactPhone || null,
          businessEmail: data.businessEmail || null,
          website: data.website || null,
           operatingTimezone: data.operatingTimezone,
           serviceCapabilities: data.serviceCapabilities,
           travelBufferMinutes: parseInt(data.travelBufferMinutes) || 0,
           turnaroundBufferMinutes: parseInt(data.turnaroundBufferMinutes) || 0,
           onboardingComplete: true,
            expectedCompanyId: active?.company.id,
         }),
      });
      if (!response.ok) throw new Error((await response.json()).message || 'Failed to update profile');
      return response.json();
    },
    onMutate: () => ({ scope }),
    onSuccess: async (_, __, context) => {
      if (!mounted.current || context?.scope !== scopeRef.current) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['partner-company'] }),
        queryClient.invalidateQueries({ queryKey: ['partner-companies'] }),
        queryClient.invalidateQueries({ queryKey: ['partner-company-team'] }),
      ]);
      if (!mounted.current || context?.scope !== scopeRef.current) return;
      setSaveError("");
      setEditDialogOpen(false);
      toast({
        title: t('common.success'),
        description: t('dashboard.mover.profile.updateSuccess'),
      });
      if (returnPage) navigate(`/mover/dashboard/${returnPage}?partnerCompany=${encodeURIComponent(active!.company.id)}`);
    },
    onError: (_, __, context) => {
      if (!mounted.current || context?.scope !== scopeRef.current) return;
      setSaveError(i18n.language.startsWith("es") ? "No se guardó el perfil. Revisa el nombre (1–200 caracteres), la zona horaria y los valores numéricos e inténtalo de nuevo." : "The profile was not saved. Check the company name (1–200 characters), time zone and numeric values, then try again.");
      toast({
        title: t('common.error'),
        description: t('dashboard.mover.profile.updateError'),
        variant: "destructive",
      });
    },
  });

  const openEditDialog = () => {
    setSaveError("");
    if (profileData) {
      setEditForm({
        companyName: profileData.companyName || "",
        description: profileData.description || "",
        yearsInBusiness: profileData.yearsInBusiness?.toString() || "",
        taxId: profileData.taxId || "",
        moveTypes: profileData.moveTypes || [],
        vehicleTypes: profileData.vehicleTypes || [],
        serviceAreas: profileData.serviceAreas?.join(', ') || "",
        operatingHours: profileData.operatingHours || "",
        contactPhone: profileData.contactPhone || "",
        businessEmail: profileData.businessEmail || "",
        website: profileData.website || "",
         operatingTimezone: profileData.operatingTimezone || "America/Mexico_City",
         serviceCapabilities: profileData.serviceCapabilities || [],
         travelBufferMinutes: String(profileData.travelBufferMinutes ?? 60),
         turnaroundBufferMinutes: String(profileData.turnaroundBufferMinutes ?? 30),
      });
    }
    setEditDialogOpen(true);
  };
  useEffect(() => {
    if (returnPage && profileData && can("company:manage") && !openedSetup.current) {
      openedSetup.current = true;
      openEditDialog();
    }
  }, [returnPage, profileData, can]);

  const updateEditField = (field: string, value: string | string[]) => {
    setEditForm(prev => ({ ...prev, [field]: value }));
  };

  const toggleArrayItem = (field: string, item: string) => {
    const current = editForm[field as keyof typeof editForm] as string[];
    if (current.includes(item)) {
      updateEditField(field, current.filter(i => i !== item));
    } else {
      updateEditField(field, [...current, item]);
    }
  };

  const isSpanish = i18n.language.startsWith('es');

  const sidebarLinks = [
    { href: "/mover/dashboard", label: t('dashboard.mover.nav.overview'), icon: LayoutDashboard },
    { href: "/mover/dashboard/profile", label: t('dashboard.mover.nav.profile'), icon: Building2 },
    { href: "/mover/dashboard/company", label: isSpanish ? "Empresa y equipo" : "Company & team", icon: Users },
    { href: "/mover/dashboard/documents", label: isSpanish ? 'Documentos' : 'Documents', icon: FileCheck },
    { href: "/mover/dashboard/jobs", label: t('dashboard.mover.nav.jobs'), icon: Truck },
    { href: "/mover/dashboard/quotes", label: t('dashboard.mover.nav.quotes'), icon: FileText },
    { href: "/mover/dashboard/fleet", label: t('dashboard.mover.nav.fleet'), icon: Car },
    { href: "/mover/dashboard/drivers", label: t('dashboard.mover.nav.drivers'), icon: Users },
    { href: "/mover/dashboard/calendar", label: isSpanish ? "Calendario operativo" : "Operations calendar", icon: CalendarDays },
  ];

  const moveTypeLabels: Record<string, string> = {
    local: t('onboarding.moveTypes.local'),
    longDistance: t('onboarding.moveTypes.longDistance'),
    commercial: t('onboarding.moveTypes.commercial'),
    residential: t('onboarding.moveTypes.residential'),
    packing: t('onboarding.moveTypes.packing'),
    storage: t('onboarding.moveTypes.storage'),
    specialItems: t('onboarding.moveTypes.specialItems'),
    international: t('onboarding.moveTypes.international'),
  };

  const vehicleTypeLabels: Record<string, string> = {
    van: t('onboarding.vehicleTypes.van'),
    smallTruck: t('onboarding.vehicleTypes.smallTruck'),
    mediumTruck: t('onboarding.vehicleTypes.mediumTruck'),
    largeTruck: t('onboarding.vehicleTypes.largeTruck'),
    trailer: t('onboarding.vehicleTypes.trailer'),
    motorcycle: t('onboarding.vehicleTypes.motorcycle'),
  };

  if (isLoading) {
    return (
      <DashboardLayout links={sidebarLinks} userType="mover">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-8 w-8 animate-spin text-[var(--usg-orange)]" />
        </div>
      </DashboardLayout>
    );
  }
  if (loadError) return <DashboardLayout links={sidebarLinks} userType="mover">
    <OperationalResourceError error={loadError} retry={() => void refetch()} />
  </DashboardLayout>;

  return (
    <DashboardLayout links={sidebarLinks} userType="mover">
      <div className="flex min-w-0 flex-col gap-4 lg:gap-6">
        <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <div className="min-w-0 break-words">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--usg-ink)]">{t('dashboard.mover.profile.title')}</h1>
            <p className="text-muted-foreground">{profileData?.companyName || t('dashboard.mover.profile.noProfile')}</p>
          </div>
          <Dialog open={editDialogOpen} onOpenChange={setEditDialogOpen}>
             <DialogTrigger asChild>
              <Button onClick={openEditDialog} disabled={!can("company:manage")} className="bg-[var(--usg-orange)] text-[var(--usg-ink)] hover:bg-orange-600">
                <Pencil className="h-4 w-4 mr-2" />
                {t('dashboard.mover.profile.edit')}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{t('dashboard.mover.profile.editTitle')}</DialogTitle>
              </DialogHeader>
              <div className="space-y-6 py-4">
                 <p className="text-sm">{isSpanish ? "Para completar el perfil solo se requiere el nombre de la empresa (1–200 caracteres). Los demás datos son opcionales. Esto no aprueba documentos ni habilita la operación." : "Only the company name (1–200 characters) is required to complete the profile. Other details are optional. This does not approve documents or enable operations."}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>{t('onboarding.companyName')}</Label>
                    <Input aria-label={t('onboarding.companyName')} maxLength={200} required value={editForm.companyName} onChange={(e) => updateEditField('companyName', e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label>{t('onboarding.taxId')}</Label>
                    <Input value={editForm.taxId} onChange={(e) => updateEditField('taxId', e.target.value)} />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>{t('onboarding.description')}</Label>
                  <Textarea value={editForm.description} onChange={(e) => updateEditField('description', e.target.value)} rows={3} />
                </div>
                 <div className="grid gap-4 sm:grid-cols-3"><div className="space-y-2"><Label>{t('onboarding.yearsInBusiness')}</Label><Input type="number" value={editForm.yearsInBusiness} onChange={(e) => updateEditField('yearsInBusiness', e.target.value)} /></div><div className="space-y-2"><Label>{isSpanish ? "Zona horaria" : "Time zone"}</Label><Input value={editForm.operatingTimezone} onChange={(e) => updateEditField('operatingTimezone', e.target.value)} /></div><div className="space-y-2"><Label>{isSpanish ? "Horas de operación" : "Operating hours"}</Label><Input value={editForm.operatingHours} onChange={(e) => updateEditField('operatingHours', e.target.value)} /></div></div>
                <div className="space-y-2">
                  <Label>{t('onboarding.moveTypes.title')}</Label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {MOVE_TYPES.map((type) => (
                      <div key={type.id} className="flex items-center space-x-2">
                        <Checkbox checked={editForm.moveTypes.includes(type.id)} onCheckedChange={() => toggleArrayItem('moveTypes', type.id)} />
                        <Label className="font-normal">{t(type.labelKey)}</Label>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>{t('onboarding.vehicleTypes.title')}</Label>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {VEHICLE_TYPES.map((type) => (
                      <div key={type.id} className="flex items-center space-x-2">
                        <Checkbox checked={editForm.vehicleTypes.includes(type.id)} onCheckedChange={() => toggleArrayItem('vehicleTypes', type.id)} />
                        <Label className="font-normal">{t(type.labelKey)}</Label>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>{t('onboarding.contactPhone')}</Label>
                    <Input value={editForm.contactPhone} onChange={(e) => updateEditField('contactPhone', e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    <Label>{t('common.businessEmail')}</Label>
                    <Input type="email" value={editForm.businessEmail} onChange={(e) => updateEditField('businessEmail', e.target.value)} />
                  </div>
                </div>
                <div className="space-y-2">
                  <Label>{t('onboarding.serviceAreas')}</Label>
                  <Input value={editForm.serviceAreas} onChange={(e) => updateEditField('serviceAreas', e.target.value)} placeholder="CDMX, Guadalajara, Monterrey" />
                </div>
                 <div className="grid gap-4 sm:grid-cols-3"><div className="space-y-2 sm:col-span-2"><Label>{isSpanish ? "Sitio web" : "Website"}</Label><Input type="url" value={editForm.website} onChange={(e) => updateEditField('website', e.target.value)} placeholder="https://..." /></div><div className="space-y-2"><Label>{isSpanish ? "Buffer de viaje (min)" : "Travel buffer (min)"}</Label><Input type="number" value={editForm.travelBufferMinutes} onChange={(e) => updateEditField('travelBufferMinutes', e.target.value)} /></div></div>
                 <div className="space-y-2"><Label htmlFor="turnaround-buffer">{isSpanish ? "Buffer entre servicios (min)" : "Turnaround buffer (min)"}</Label><Input id="turnaround-buffer" type="number" min={0} max={1440} value={editForm.turnaroundBufferMinutes} onChange={e => updateEditField("turnaroundBufferMinutes", e.target.value)} /></div>
                 {saveError && <p role="alert" className="text-sm text-destructive">{saveError}</p>}
                <Button onClick={() => updateMutation.mutate(editForm)} className="w-full bg-[var(--usg-orange)] text-[var(--usg-ink)] hover:bg-orange-600" disabled={updateMutation.isPending || !companyProfileSetup(editForm).requirementsMet}>
                  {updateMutation.isPending ? t('common.loading') : t('common.save')}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
        {fromTeam && <Button variant="outline" onClick={() => navigate(`/mover/dashboard/company?partnerCompany=${encodeURIComponent(active!.company.id)}`)}>{isSpanish ? "Volver a Empresa y equipo" : "Return to Company & team"}</Button>}
        {returnPage && !fromTeam && <Button variant="outline" onClick={() => navigate(`/mover/dashboard/${returnPage}?partnerCompany=${encodeURIComponent(active!.company.id)}`)}>{isSpanish ? "Volver sin guardar" : "Return without saving"}</Button>}

        {profileData ? (
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
            <Card className="min-w-0 break-words">
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center justify-between gap-3">
                  {t('dashboard.mover.profile.company')}
                  {profileData.partnerStatus === "active" ? <Badge variant="outline">{isSpanish ? "Mover activo" : "Active Mover"}</Badge> : <Badge variant={profileData.verificationStatus === 'verified' ? 'default' : 'secondary'} className={profileData.verificationStatus === 'verified' ? 'bg-green-500' : ''}>
                    {profileData.verificationStatus === 'verified' ? (
                      <><CheckCircle2 className="h-3 w-3 mr-1" />{t('dashboard.mover.profile.verified')}</>
                    ) : (
                      <><AlertCircle className="h-3 w-3 mr-1" />{t('dashboard.mover.profile.pending')}</>
                    )}
                  </Badge>}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div>
                  <h3 className="break-words text-xl font-bold text-[var(--usg-ink)]">{profileData.companyName || '-'}</h3>
                  <p className="text-sm text-slate-500 mt-1">{profileData.description || '-'}</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 text-sm">
                  <div><span className="text-slate-500">RFC:</span> <span className="font-medium">{profileData.taxId || '-'}</span></div>
                  <div><span className="text-slate-500">{t('dashboard.mover.profile.years')}:</span> <span className="font-medium">{profileData.yearsInBusiness || 0}</span></div>
                </div>
              </CardContent>
            </Card>

            <Card className="min-w-0 break-words">
              <CardHeader>
                <CardTitle>{t('dashboard.mover.profile.contact')}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2 break-all text-sm">
                  <Phone className="h-4 w-4 text-slate-400" />
                  <span>{profileData.contactPhone || '-'}</span>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <Globe className="h-4 w-4 text-slate-400" />
                  <span>{profileData.businessEmail || '-'}</span>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <MapPin className="h-4 w-4 text-slate-400" />
                  <span>{profileData.serviceAreas?.join(', ') || '-'}</span>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <Clock className="h-4 w-4 text-slate-400" />
                  <span>{profileData.operatingHours || '-'}</span>
                </div>
              </CardContent>
            </Card>

            <Card className="min-w-0 break-words">
              <CardHeader>
                <CardTitle>{t('dashboard.mover.profile.fleet')}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                   <div className="min-w-0 break-words text-center p-4 bg-slate-50 rounded-lg sm:col-span-2"><div className="break-all text-2xl font-bold text-[var(--usg-ink)]">{profileData.operatingTimezone || "America/Mexico_City"}</div><div className="text-sm text-slate-500">{isSpanish ? "Zona horaria operativa" : "Operating timezone"}</div></div>
                </div>
                <div>
                  <div className="text-sm text-slate-500 mb-2">{t('onboarding.vehicleTypes.title')}</div>
                  <div className="flex flex-wrap gap-1">
                    {profileData.vehicleTypes?.map((type: string) => (
                      <Badge key={type} variant="outline">{vehicleTypeLabels[type] || type}</Badge>
                    )) || <span className="text-slate-400">-</span>}
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card className="min-w-0 break-words">
              <CardHeader>
                <CardTitle>{t('dashboard.mover.profile.services')}</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {profileData.moveTypes?.map((type: string) => (
                    <Badge key={type} className="bg-[var(--usg-lavender)] text-[var(--usg-purple)]">{moveTypeLabels[type] || type}</Badge>
                  )) || <span className="text-slate-400">-</span>}
                </div>
              </CardContent>
            </Card>
          </div>
        ) : (
          <Card>
            <CardContent className="p-8">
              <div className="flex items-center justify-center h-40 text-slate-400">
                {t('dashboard.mover.profile.noProfile')}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </DashboardLayout>
  );
}
