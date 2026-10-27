import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronsUpDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AccountIdentity } from "@/components/AccountIdentity";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { organizationRequest, type OrganizationUser, useCreateOrganization } from "@/lib/organization";
import { cn } from "@/lib/utils";
import { accountChoicesRetiredEvent } from "@/lib/accountLifecycle";

type OwnerResponse = { users: OrganizationUser[] };

function localizedCreateError(error: unknown, es: boolean, mover: boolean) {
  const raw = error instanceof Error ? error.message : "";
  const body = raw.includes(":") ? raw.slice(raw.indexOf(":") + 1).trim() : raw;
  let code: string | undefined;
  let supportRef: string | undefined;
  try {
    const parsed = JSON.parse(body);
    code = typeof parsed?.code === "string" ? parsed.code : undefined;
    if (typeof parsed?.supportRef === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(parsed.supportRef)) supportRef = parsed.supportRef;
  } catch {
    // Only allowlisted codes and validated support references are presented.
  }
  const messages: Record<string, { es: string; en: string }> = {
    OWNER_UNAVAILABLE: { es: "La cuenta propietaria ya no está disponible. Actualiza la lista e inténtalo de nuevo.", en: "The selected owner is no longer available. Refresh the list and try again." },
    INVALID_MOVER: { es: "No se pudo validar la información del Mover. Revisa los datos e inténtalo de nuevo.", en: "Mover details could not be validated. Check the information and try again." },
    MOVER_CONFLICT: { es: "No se pudo completar la creación por un conflicto. Revisa la información e inténtalo de nuevo.", en: "A conflict prevented this Mover from being created. Review the information and try again." },
    MOVER_CREATE_FAILED: { es: "No se pudo crear el Mover. Inténtalo de nuevo.", en: "The Mover could not be created. Please try again." },
    INVALID_CLIENT: { es: "No se pudo validar la empresa cliente. Revisa los datos e inténtalo de nuevo.", en: "Client company details could not be validated. Check the information and try again." },
    CLIENT_CONFLICT: { es: "No se pudo completar la creación por un conflicto. Revisa la información e inténtalo de nuevo.", en: "A conflict prevented this client company from being created. Review the information and try again." },
    CLIENT_CREATE_FAILED: { es: "No se pudo crear la empresa cliente. Inténtalo de nuevo.", en: "The client company could not be created. Please try again." },
    COMPANY_CREATE_FAILED: { es: "No se pudo crear la empresa. Inténtalo de nuevo.", en: "The company could not be created. Please try again." },
  };
  const fallback = mover
    ? { es: "No se pudo crear el Mover. Inténtalo de nuevo.", en: "The Mover could not be created. Please try again." }
    : { es: "No se pudo crear la empresa cliente. Inténtalo de nuevo.", en: "The client company could not be created. Please try again." };
  const message = messages[code || ""]?.[es ? "es" : "en"] || fallback[es ? "es" : "en"];
  return supportRef ? `${message} ${es ? "Referencia de soporte" : "Support reference"}: ${supportRef}` : message;
}

export function CreateMoverDialog({ open, onOpenChange, classification = "partner" }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classification?: "client" | "partner";
}) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const mover = classification === "partner";
  const { toast } = useToast();
  const create = useCreateOrganization();
  const [name, setName] = useState("");
  const [ownerUserId, setOwnerUserId] = useState("");
  const [ownerSearch, setOwnerSearch] = useState("");
  const [ownerMenuOpen, setOwnerMenuOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [ownerRejected, setOwnerRejected] = useState(false);
  useEffect(() => {
    const retire = () => { setOwnerUserId(""); setOwnerMenuOpen(false); };
    window.addEventListener(accountChoicesRetiredEvent, retire);
    return () => window.removeEventListener(accountChoicesRetiredEvent, retire);
  }, []);

  const owners = useQuery<OwnerResponse>({
    queryKey: ["/api/admin/organization/mover-owners"],
    queryFn: async () => {
      const result = await organizationRequest<OwnerResponse>("/api/admin/organization/mover-owners");
      if (!Array.isArray(result?.users)) throw new Error("Owner choices unavailable");
      return result;
    },
    enabled: open,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    retry: false,
  });
  // Cached results must not be selectable while a fresh lifecycle check is
  // pending (including reopen, focus, deletion invalidation and failed refresh).
  const ownersReady = open && owners.isSuccess && !owners.isFetching;
  const ownerList = ownersReady ? owners.data.users : [];
  useEffect(() => {
    if (ownersReady && ownerUserId && !owners.data.users.some(user => user.id === ownerUserId)) {
      setOwnerUserId("");
      setOwnerRejected(true);
    }
  }, [ownersReady, owners.data, ownerUserId]);
  const selectedOwner = ownerList.find(user => user.id === ownerUserId);
  const reset = () => {
    setName("");
    setOwnerUserId("");
    setOwnerSearch("");
    setOwnerMenuOpen(false);
    setOwnerRejected(false);
  };
  const changeOpen = (next: boolean) => {
    if (create.isPending || submitting) return;
    if (!next) reset();
    onOpenChange(next);
  };
  const submit = () => {
    if (!name.trim() || !selectedOwner || !ownersReady || ownerRejected || create.isPending || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    create.mutate({ name: name.trim(), classification, ownerUserId }, {
      onSuccess: () => {
        reset();
        onOpenChange(false);
        toast({ title: mover ? (es ? "Mover creado" : "Mover created") : (es ? "Empresa cliente creada" : "Client company created") });
      },
      onError: error => {
        const raw = error instanceof Error ? error.message : "";
        const body = raw.includes(":") ? raw.slice(raw.indexOf(":") + 1).trim() : raw;
        try {
          if (JSON.parse(body)?.code === "OWNER_UNAVAILABLE") {
            setOwnerRejected(true);
            setOwnerUserId("");
            setOwnerSearch("");
            void owners.refetch();
          }
        } catch {
          // Unknown errors stay generic and do not change the current selection.
        }
        toast({
          title: mover ? (es ? "No se pudo crear el Mover" : "Could not create Mover") : (es ? "No se pudo crear la empresa cliente" : "Could not create client company"),
          description: localizedCreateError(error, es, mover),
          variant: "destructive",
        });
      },
      onSettled: () => { submittingRef.current = false; setSubmitting(false); },
    });
  };

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogContent
      className="min-w-0 max-w-lg [overflow-wrap:anywhere]"
      onEscapeKeyDown={event => { if (create.isPending || submitting) event.preventDefault(); }}
      onPointerDownOutside={event => { if (create.isPending || submitting) event.preventDefault(); }}
    >
      <DialogHeader>
        <DialogTitle>{mover ? (es ? "Crear Mover" : "Create Mover") : (es ? "Crear empresa cliente" : "Create client company")}</DialogTitle>
        <p className="text-sm text-muted-foreground">{mover
          ? (es ? "Una empresa, una identidad y su propietario inicial. No concede roles de plataforma." : "One company identity with its initial owner. No platform role is granted.")
          : (es ? "Crea una empresa cliente con un propietario existente. No crea un perfil Mover ni copia datos personales." : "Create a client company with an existing owner. This does not create a Mover profile or copy personal data.")}</p>
      </DialogHeader>
      <div className="min-w-0 space-y-4">
        <div className="min-w-0 space-y-2">
          <label htmlFor="create-mover-company-name" className="text-sm font-medium">{es ? "Nombre de empresa" : "Company name"}</label>
          <Input
            id="create-mover-company-name"
            value={name}
            onChange={event => setName(event.target.value)}
            placeholder={es ? "Nombre de empresa" : "Company name"}
            autoComplete="organization"
            disabled={create.isPending || submitting}
          />
        </div>
        <div className="min-w-0 space-y-2">
          <label className="text-sm font-medium" id="create-mover-owner-label">{es ? "Propietario" : "Owner"}</label>
          <Popover open={ownerMenuOpen} onOpenChange={setOwnerMenuOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                role="combobox"
                aria-labelledby="create-mover-owner-label"
                aria-expanded={ownerMenuOpen}
                disabled={create.isPending || submitting}
                className="h-auto min-h-10 w-full min-w-0 justify-between gap-2 whitespace-normal text-left"
              >
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {selectedOwner
                    ? <AccountIdentity account={selectedOwner} />
                    : (es ? "Selecciona propietario" : "Select owner")}
                </span>
                <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              className="w-[var(--radix-popover-trigger-width)] max-w-[calc(100vw-2rem)] min-w-0 p-0"
            >
              <Command filter={(value, search) => value.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0}>
                <CommandInput
                  value={ownerSearch}
                  onValueChange={setOwnerSearch}
                  placeholder={es ? "Buscar por nombre o correo..." : "Search by name or email..."}
                  aria-label={es ? "Buscar propietarios" : "Search owners"}
                />
                <CommandList className="max-h-64 overflow-x-hidden">
                  {owners.isFetching && <div className="px-3 py-5 text-center text-sm text-muted-foreground" role="status">{es ? "Cargando cuentas..." : "Loading accounts..."}</div>}
                  {owners.isError && !owners.isFetching && <div className="space-y-2 px-3 py-4 text-center" role="alert">
                    <p className="text-sm text-destructive">{es ? "No se pudieron cargar las cuentas." : "Accounts could not be loaded."}</p>
                    <Button type="button" size="sm" variant="outline" onClick={() => owners.refetch()}>{es ? "Reintentar" : "Retry"}</Button>
                  </div>}
                  {ownersReady && <>
                    <CommandEmpty>{es ? "No se encontraron cuentas." : "No accounts found."}</CommandEmpty>
                    <CommandGroup>
                      {ownerList.map(user => {
                        const searchable = [user.fullName, user.firstName, user.lastName, user.email]
                          .filter(Boolean).join(" ");
                        return <CommandItem
                          key={user.id}
                          value={`${searchable} ${user.id}`}
                          onSelect={() => {
                            setOwnerUserId(user.id);
                            setOwnerRejected(false);
                            setOwnerSearch("");
                            setOwnerMenuOpen(false);
                          }}
                          className="min-w-0 items-start whitespace-normal [overflow-wrap:anywhere]"
                        >
                          <Check className={cn("mt-0.5 h-4 w-4 shrink-0", ownerUserId === user.id ? "opacity-100" : "opacity-0")} />
                          <span className="min-w-0 max-w-full flex-1"><AccountIdentity account={user} /></span>
                        </CommandItem>;
                      })}
                    </CommandGroup>
                  </>}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
          {ownerRejected && <p role="alert" className="text-sm text-destructive">{es
            ? "La cuenta propietaria ya no está disponible. Selecciona otra cuenta de la lista actualizada."
            : "The selected owner is no longer available. Select another account from the refreshed list."}</p>}
        </div>
      </div>
      <DialogFooter className="flex-col-reverse gap-2 sm:flex-row">
        <Button variant="outline" disabled={create.isPending || submitting} onClick={() => changeOpen(false)}>{es ? "Cancelar" : "Cancel"}</Button>
        <Button disabled={!name.trim() || !selectedOwner || ownerRejected || create.isPending || submitting || !ownersReady} onClick={submit}>
          {create.isPending || submitting ? (es ? "Creando..." : "Creating...") : mover ? (es ? "Crear Mover" : "Create Mover") : (es ? "Crear cliente" : "Create client")}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
