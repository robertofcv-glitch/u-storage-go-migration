import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Check, ChevronDown, LoaderCircle, MailPlus, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { accountChoicesRetiredEvent } from "@/lib/accountLifecycle";

export type RegisteredAccount = {
  id: string;
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  associationStatus?: string | null;
};

type EmailStatus = "new" | "registration_required" | "registered" | "member" | "invited" | "unavailable" | null;
type AccountOptionsPage = {
  users: RegisteredAccount[];
  emailExists?: boolean;
  canInviteEmail?: boolean;
  emailStatus?: EmailStatus;
  nextCursor?: string | null;
};

type Props = {
  value: string;
  selectedUser: RegisteredAccount | null;
  onValueChange: (value: string) => void;
  onUserChange: (user: RegisteredAccount | null) => void;
  queryUsers: (query: string, cursor?: string, signal?: AbortSignal) => Promise<AccountOptionsPage>;
  scopeKey: string;
  disabled?: boolean;
  inputId: string;
  onNewEmailReady: (ready: boolean) => void;
};

const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const accountName = (user: RegisteredAccount) => user.fullName?.trim()
  || [user.firstName, user.lastName].filter(Boolean).join(" ").trim()
  || user.email
  || user.id;
const isSetupError = (error: unknown) => {
  const raw = error instanceof Error ? error.message : "";
  try {
    const parsed = JSON.parse(raw.includes(":") ? raw.slice(raw.indexOf(":") + 1).trim() : raw);
    return /schema|migration|table|column|setup|personnel/i.test(String(parsed?.code || ""));
  } catch {
    return /schema|migration|required setup/i.test(raw);
  }
};

export function RegisteredAccountPicker({
  value, selectedUser, onValueChange, onUserChange, queryUsers, scopeKey, disabled, inputId,
  onNewEmailReady,
}: Props) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith("es");
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [query, setQuery] = useState(value.trim());
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setOpen(false); setActiveIndex(0); }, [scopeKey, disabled]);
  const onNewEmailReadyRef = useRef(onNewEmailReady);
  onNewEmailReadyRef.current = onNewEmailReady;
  useEffect(() => {
    const retire = () => {
      onUserChange(null);
      onNewEmailReadyRef.current(false);
      setOpen(false);
    };
    window.addEventListener(accountChoicesRetiredEvent, retire);
    return () => window.removeEventListener(accountChoicesRetiredEvent, retire);
  }, [onUserChange]);

  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(value.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [value]);

  const search = useInfiniteQuery({
    queryKey: ["registered-account-options", scopeKey, query],
    queryFn: async ({ pageParam, signal }) => {
      const page = await queryUsers(query, pageParam, signal);
      if (!Array.isArray(page?.users) || !page.users.every(user => typeof user?.id === "string") ||
        page.nextCursor != null && typeof page.nextCursor !== "string") throw new Error("Account choices unavailable");
      return page;
    },
    initialPageParam: "",
    getNextPageParam: last => last.nextCursor || undefined,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: "always",
  });
  const results = useMemo(() => search.data?.pages.flatMap(page => page.users) || [], [search.data]);
  const exactSearchReady = query.toLocaleLowerCase() === value.trim().toLocaleLowerCase()
    && search.isSuccess && !search.isFetching;
  const exactEmail = value.trim().toLocaleLowerCase();
  const exactRegisteredUser = results.find(user => user.email?.trim().toLocaleLowerCase() === exactEmail);
  const exactEmailPage = search.data?.pages[0];
  const exactEmailLookup = validEmail(value) && query.toLocaleLowerCase() === exactEmail;
  const exactEmailAlreadyExists = exactEmailLookup && exactEmailPage?.emailExists === true;
  const emailStatus = exactEmailLookup ? exactEmailPage?.emailStatus : undefined;
  const registrationRequired = exactSearchReady && emailStatus === "registration_required";
  const emailStatusBlocksInvite = emailStatus === "registered" || emailStatus === "member" ||
    emailStatus === "invited" || emailStatus === "unavailable";
  const invitePermission = exactEmailPage?.canInviteEmail === true ||
    (exactEmailPage?.canInviteEmail === undefined && !exactEmailAlreadyExists);
  const inviteAsNew = exactSearchReady && validEmail(value) && !selectedUser &&
    !exactRegisteredUser && !emailStatusBlocksInvite && invitePermission;
  const exactStatusMessage = exactSearchReady && !exactRegisteredUser
    ? emailStatus === "member"
      ? (es ? "Este correo ya pertenece a un miembro de la empresa." : "This email already belongs to a company member.")
      : emailStatus === "invited"
        ? (es ? "Ya se envió una invitación a este correo." : "An invitation has already been sent to this email.")
        : emailStatus === "unavailable"
          ? (es ? "Este correo no está disponible para invitar." : "This email is not available to invite.")
          : registrationRequired
            ? null
            : exactEmailAlreadyExists && !exactEmailPage?.canInviteEmail
              ? (es ? "Esta cuenta registrada ya pertenece a la empresa o no está disponible para añadir." : "This registered account already belongs to the company or is unavailable to add.")
              : null
    : null;
  useEffect(() => {
    onNewEmailReadyRef.current(inviteAsNew);
  }, [inviteAsNew]);
  useEffect(() => {
    // Selection is authority-bearing: retire it during every lifecycle refresh.
    if (selectedUser && (search.isError || (search.isSuccess && !search.isFetching &&
      query === selectedUser.email && !results.some(user => user.id === selectedUser.id && !user.associationStatus)))) onUserChange(null);
  }, [search.isFetching, search.isError, search.isSuccess, query, results, selectedUser, onUserChange]);

  const choose = (user: RegisteredAccount) => {
    if (user.associationStatus || search.isFetching || search.isError) return;
    onUserChange(user);
    onValueChange(user.email || "");
    inputRef.current?.focus({ preventScroll: true });
    setOpen(false);
  };
  const clearSelection = () => {
    if (selectedUser) onUserChange(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const enabled = results.flatMap((user, index) => user.associationStatus ? [] : [index]);
      if (inviteAsNew) enabled.push(results.length);
      const position = enabled.indexOf(activeIndex);
      const next = event.key === "ArrowDown"
        ? enabled[Math.min(open ? position + 1 : 0, enabled.length - 1)]
        : enabled[Math.max(0, position - 1)];
      setActiveIndex(next ?? 0);
      if (next !== undefined) document.getElementById(`${listId}-option-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Enter" && open) {
      if (activeIndex < results.length && results[activeIndex]) {
        event.preventDefault();
        choose(results[activeIndex]);
      } else if (inviteAsNew && activeIndex === results.length) {
        event.preventDefault();
        setOpen(false);
      }
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  return <Popover open={open && !disabled} onOpenChange={setOpen}><div className="relative min-w-0">
    <PopoverAnchor asChild><div className="relative">
      <Input
        ref={inputRef}
        id={inputId}
        type="text"
        autoComplete="email"
        value={value}
        disabled={disabled}
        onFocus={() => setOpen(true)}
        onChange={event => {
          clearSelection();
          onValueChange(event.target.value);
          setOpen(true);
          setActiveIndex(0);
        }}
        onKeyDown={onKeyDown}
        placeholder={es ? "Nombre o correo de la cuenta" : "Account name or email"}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && (results[activeIndex] || inviteAsNew && activeIndex === results.length) ? `${listId}-option-${activeIndex}` : undefined}
        aria-label={es ? "Buscar cuenta registrada o escribir correo nuevo" : "Search registered account or type a new email"}
        aria-describedby={`${inputId}-hint`}
      />
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
    </div></PopoverAnchor>
    <p id={`${inputId}-hint`} className="mt-1 text-xs text-muted-foreground">
      {es ? "Busca una cuenta registrada por nombre o correo. Para una cuenta nueva, escribe el correo completo." : "Search registered accounts by name or email. For a new account, enter the complete email."}
    </p>
    {selectedUser && <div className="mt-2 flex min-w-0 items-center gap-2 rounded-md border bg-muted/30 px-3 py-2 text-sm">
      <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
      <span className="min-w-0 flex-1 break-words"><span className="font-medium">{accountName(selectedUser)}</span>{selectedUser.email && <span className="ml-2 text-muted-foreground">{selectedUser.email}</span>}</span>
      <span className="sr-only">{es ? "Cuenta existente seleccionada" : "Existing account selected"}</span>
    </div>}
    <PopoverContent id={listId} role="listbox" align="start" aria-label={es ? "Resultados de cuentas registradas" : "Registered account results"}
      onOpenAutoFocus={event => event.preventDefault()}
      onCloseAutoFocus={event => event.preventDefault()}
      onInteractOutside={event => { if (event.target === inputRef.current) event.preventDefault(); }}
      className="max-h-64 w-[var(--radix-popover-trigger-width)] overflow-x-hidden p-1">
      {search.isFetching && !search.isFetchingNextPage ? <p role="status" className="flex items-center justify-center gap-2 px-3 py-4 text-sm text-muted-foreground"><LoaderCircle aria-hidden="true" className="h-4 w-4 animate-spin" />{es ? "Buscando cuentas…" : "Searching accounts…"}</p> : search.isError ? <div role="alert" className="space-y-2 px-3 py-4 text-center">
        <p className="text-sm text-destructive">{isSetupError(search.error)
          ? (es ? "La búsqueda de cuentas requiere que se complete la configuración del servidor. No se puede confirmar que este correo sea una cuenta nueva." : "Account search requires server setup to be completed. This email cannot be confirmed as a new account.")
          : (es ? "No se pudieron verificar las cuentas. No puedes invitar un correo nuevo hasta que la búsqueda se complete." : "Accounts could not be verified. A new email cannot be invited until search succeeds.")}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void search.refetch()}><RefreshCw aria-hidden="true" className="mr-2 h-3.5 w-3.5" />{es ? "Reintentar búsqueda" : "Retry search"}</Button>
      </div> : <>
        {exactStatusMessage && <p className="px-3 py-3 text-center text-sm text-muted-foreground">{exactStatusMessage}</p>}
        {!results.length && !exactStatusMessage && <p className="px-3 py-3 text-center text-sm text-muted-foreground">{es ? "No hay cuentas registradas que coincidan." : "No registered accounts match."}</p>}
        {results.map((user, index) => <button
          key={user.id}
          id={`${listId}-option-${index}`}
          type="button"
          role="option"
          disabled={!!user.associationStatus}
          aria-disabled={!!user.associationStatus}
          aria-selected={selectedUser?.id === user.id}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={() => choose(user)}
          className={`flex w-full min-w-0 items-start gap-2 rounded-sm px-3 py-2 text-left text-sm hover:bg-accent focus:bg-accent focus:outline-none ${activeIndex === index ? "bg-accent" : ""}`}
        >
          <span className="min-w-0 flex-1 break-words"><span className="block font-medium">{accountName(user)}</span><span className="block text-xs text-muted-foreground">{user.email}</span>{user.associationStatus && <span>{user.associationStatus === "invited" ? (es ? "Invitación pendiente" : "Pending invitation") : (es ? "Miembro existente" : "Existing member")}</span>}</span>
          {selectedUser?.id === user.id && <Check aria-hidden="true" className="mt-1 h-4 w-4 shrink-0" />}
        </button>)}
        {search.hasNextPage && <Button type="button" variant="outline" disabled={search.isFetching} onClick={() => void search.fetchNextPage()}>{es ? "Cargar más cuentas" : "Load more accounts"}</Button>}
        {registrationRequired && <p className="px-3 py-2 text-sm text-muted-foreground">{es
          ? "La invitación permitirá que este correo se registre o acepte la invitación."
          : "Inviting this email lets them register or accept the invitation."}</p>}
        {inviteAsNew && <button
          id={`${listId}-option-${results.length}`}
          type="button"
          role="option"
          aria-selected={activeIndex === results.length}
          onMouseEnter={() => setActiveIndex(results.length)}
          onClick={() => { inputRef.current?.focus({ preventScroll: true }); setOpen(false); }}
          className={`flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-sm font-medium text-primary hover:bg-accent focus:bg-accent focus:outline-none ${activeIndex === results.length ? "bg-accent" : ""}`}
         ><MailPlus aria-hidden="true" className="h-4 w-4 shrink-0" />{registrationRequired
            ? (es ? `Invitar a ${value.trim()} a registrarse o aceptar` : `Invite ${value.trim()} to register or accept`)
            : (es ? `Invitar ${value.trim()} como cuenta nueva` : `Invite ${value.trim()} as a new account`)}</button>}
      </>}
    </PopoverContent>
  </div></Popover>;
}
