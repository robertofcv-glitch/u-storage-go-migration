import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCurrentIdentity } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMoverScope } from "./api";
import { FinanceSection } from "./FinanceSection";

interface FinanceCompany {
  id: string;
  companyName: string;
  internal: boolean;
}

interface FinanceCompaniesResponse {
  companies: FinanceCompany[];
}

export function MoverFinanceAccess() {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const scope = useMoverScope();
  const identity = useCurrentIdentity();
  const client = useQueryClient();
  const [companyId, setCompanyId] = useState("");
  const access = identity.data?.isImpersonated
    ? identity.data.operatorAccess
    : identity.data?.user;
  const permissions = access?.effectivePermissions || [];
  const allowed = permissions.includes("*") || permissions.includes("module:payments");
  const queryKey = ["/api/admin/mover-finance/companies", scope] as const;
  const companiesQuery = useQuery<FinanceCompaniesResponse>({
    queryKey,
    enabled: allowed,
    retry: false,
    queryFn: async ({ signal }) => {
      const response = await fetch("/api/admin/mover-finance/companies", {
        credentials: "include",
        signal,
      });
      if (!response.ok) throw new Error(String(response.status));
      return response.json() as Promise<FinanceCompaniesResponse>;
    },
  });

  useEffect(() => () => {
    void client.cancelQueries({ queryKey });
    client.removeQueries({ queryKey });
  }, [client, scope]);

  const selectedCompany = companiesQuery.data?.companies.find((company) => company.id === companyId);

  return (
    <section className="space-y-5 rounded-2xl border border-border/80 bg-gradient-to-br from-card via-card to-primary/[0.035] p-4 shadow-sm sm:p-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-primary">
            {es ? "Acceso financiero" : "Finance access"}
          </p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight">
            {es ? "Finanzas de Movers" : "Mover finance"}
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {es
              ? "Consulta evidencia financiera de una empresa. Esta vista es independiente de la activación de proveedores de pago."
              : "Review a company’s finance evidence. This view is independent of payment-provider activation."}
          </p>
        </div>
        <div className="w-full sm:max-w-sm">
          <label htmlFor="mover-finance-company" className="mb-1.5 block text-xs font-medium text-muted-foreground">
            {es ? "Empresa" : "Company"}
          </label>
          <Select value={companyId} onValueChange={setCompanyId} disabled={!allowed || companiesQuery.isLoading || !companiesQuery.data?.companies.length}>
            <SelectTrigger id="mover-finance-company" className="h-11 bg-background">
              <SelectValue placeholder={es ? "Seleccionar empresa" : "Select a company"} />
            </SelectTrigger>
            <SelectContent>
              {companiesQuery.data?.companies.map((company) => (
                <SelectItem key={company.id} value={company.id}>
                  <span className="flex items-center gap-2">
                    <span>{company.companyName}</span>
                    {company.internal && <span className="text-xs text-muted-foreground">{es ? "Interna" : "Internal"}</span>}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {!allowed ? (
        <Card className="border-dashed bg-background/60">
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {es ? "Se requiere el permiso de pagos para acceder a finanzas." : "The payments permission is required to access finance."}
          </CardContent>
        </Card>
      ) : companiesQuery.isLoading ? (
        <div className="space-y-3" aria-label={es ? "Cargando empresas" : "Loading companies"}>
          <div className="h-20 animate-pulse rounded-xl bg-muted/70" />
          <div className="h-12 animate-pulse rounded-xl bg-muted/50" />
        </div>
      ) : companiesQuery.isError ? (
        <Card className="border-destructive/30 bg-background/70">
          <CardContent className="flex flex-col items-start justify-between gap-4 py-5 sm:flex-row sm:items-center">
            <div>
              <p className="font-medium">{es ? "No se pudieron cargar las empresas." : "Companies could not be loaded."}</p>
              <p className="mt-1 text-sm text-muted-foreground">{es ? "Inténtalo de nuevo para consultar el directorio." : "Retry to load the company directory."}</p>
            </div>
            <Button variant="outline" onClick={() => void companiesQuery.refetch()}>
              <RefreshCw className="mr-2 h-4 w-4" />
              {es ? "Reintentar" : "Retry"}
            </Button>
          </CardContent>
        </Card>
      ) : !companiesQuery.data?.companies.length ? (
        <Card className="border-dashed bg-background/60">
          <CardHeader className="items-center text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/10 text-primary"><Building2 className="h-5 w-5" /></span>
            <CardTitle className="text-base">{es ? "No hay empresas disponibles" : "No companies available"}</CardTitle>
            <CardDescription>{es ? "Cuando haya empresas en el directorio, aparecerán aquí." : "Companies will appear here when they are available in the directory."}</CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      {allowed && selectedCompany && (
        <div className="border-t border-border/70 pt-5">
          <div className="mb-4 flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10 text-primary"><Building2 className="h-4 w-4" /></span>
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground">{es ? "Empresa seleccionada" : "Selected company"}</p>
              <p className="truncate font-medium">{selectedCompany.companyName}</p>
            </div>
          </div>
          <FinanceSection
            key={`${scope}${selectedCompany.id}`}
            id={selectedCompany.id}
            scope={scope}
            allowed={allowed}
            quotes={permissions.includes("*") || permissions.includes("module:quotes")}
          />
        </div>
      )}
    </section>
  );
}
