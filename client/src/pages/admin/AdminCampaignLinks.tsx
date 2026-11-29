import { useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  buildCampaignUrl, CAMPAIGN_API, CAMPAIGN_DESTINATIONS, CAMPAIGN_NOTE_LIMIT, CAMPAIGN_ORIGIN, campaignNoteSchema,
  campaignTagsSchema, externalCampaignLinkSchema, externalCampaignTags, USTORAGE_CAMPAIGNS,
  type CampaignLink, type CampaignLinkPage, type CampaignTags,
} from "@shared/campaignLinks";
import { campaignCopy, campaignDestinations, campaignPresets } from "./campaignLinksCopy";

type Copy = typeof campaignCopy.en;
const libraryKey = [CAMPAIGN_API] as const;
const fields = ["utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm"] as const;
const initial: CampaignTags = { landingPath: "/", utmSource: "", utmMedium: "", utmCampaign: "", utmContent: "" };
class CampaignRequestError extends Error {
  constructor(readonly status: number) { super("Campaign library request failed"); }
}
async function campaignRequest<T>(path: string, method: "POST" | "PATCH", body: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${CAMPAIGN_API}${path}`, {
    method, credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  });
  if (!response.ok) throw new CampaignRequestError(response.status);
  return response.json();
}
type CampaignReport = {
  timezone: string; startDate: string; endDate: string; environment: string; touch: string;
  links: Array<{ id: string; name: string; url: string; visits: number; sessions: number; submittedQuotes: number;
    bookings: number; quoteConversion: number | null; bookingConversion: number | null; contactClicks: number }>;
  coverage: { legacyQuotes: number; unattributedQuotes: number; unmatchedSessions: number;
    excludedQuotes?: number; assistedQuotes?: number; unavailableQuotes?: number; quotesWithoutRecordedSession?: number };
  definitions: string[];
};
function denied(error: CampaignRequestError | null) { return error?.status === 401 || error?.status === 403; }
function saveError(error: CampaignRequestError | null, text: Copy, fallback: string) {
  return denied(error) ? text.denied : error?.status === 503 ? text.unavailable : error?.status === 409 ? text.conflict : fallback;
}
function dateValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function CopyUrl({ url, text }: { url: string; text: Copy }) {
  const ref = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<"copied" | "failed">();
  async function copy() {
    try { await navigator.clipboard.writeText(url); setResult("copied"); }
    catch { ref.current?.focus(); ref.current?.select(); setResult("failed"); }
  }
  return <div className="min-w-0 space-y-2">
    <div className="flex flex-col gap-2 sm:flex-row">
      <Input ref={ref} aria-label={text.url} value={url} readOnly className="min-w-0 font-mono text-xs" onFocus={event => event.currentTarget.select()} />
      <Button type="button" variant="outline" onClick={() => void copy()}>{text.copy}</Button>
    </div>
    <p role="status" className="text-sm text-muted-foreground">{result === "copied" ? text.copied : result === "failed" ? text.copyFailed : ""}</p>
  </div>;
}

function NoteField({ note, onChange, text, disabled }: {
  note: string; onChange: (note: string) => void; text: Copy; disabled: boolean;
}) {
  const hintId = useId();
  return <label className="grid gap-2 text-sm font-medium">
    {text.note}
    <Textarea value={note} onChange={event => onChange(event.target.value)} disabled={disabled}
      autoComplete="off" maxLength={CAMPAIGN_NOTE_LIMIT} placeholder={text.noteExample} aria-describedby={hintId} />
    <span id={hintId} className="text-xs font-normal text-muted-foreground">{text.noteHint} · {note.length}/{CAMPAIGN_NOTE_LIMIT}</span>
  </label>;
}

function SavedLink({ item, text }: { item: CampaignLink; text: Copy }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const update = useMutation<CampaignLink, CampaignRequestError, string>({
    mutationFn: note => campaignRequest(`/${item.id}/note`, "PATCH", { note }),
    onSuccess: saved => {
      client.setQueriesData<CampaignLinkPage>({ queryKey: libraryKey }, current => current && ({
        ...current, links: current.links.map(link => link.id === saved.id ? saved : link),
      }));
      setDraft(null);
      void client.invalidateQueries({ queryKey: libraryKey });
    },
  });
  return <li className="min-w-0 space-y-3 rounded-lg border bg-card p-4">
    <h3 className="break-words font-semibold">{item.name || item.utmCampaign}</h3>
    <div className="flex flex-wrap gap-x-4 gap-y-1 break-all text-sm text-muted-foreground">
      <span>{text.origin}: <strong>{item.origin || "generated"}</strong></span>
      {item.partner && <span>{text.partner}: <strong>{item.partner}</strong></span>}
      {item.placement && <span>{text.placement}: <strong>{item.placement}</strong></span>}
      <span>{text.landing}: <strong>{item.landingPath}</strong></span>
      <span>{text.source}: <strong>{item.utmSource}</strong></span>
      <span>{text.medium}: <strong>{item.utmMedium}</strong></span>
      {item.utmContent && <span>utm_content: <strong>{item.utmContent}</strong></span>}
    </div>
    <CopyUrl key={item.url} url={item.url} text={text} />
    {draft === null ? <div className="space-y-2 border-t pt-3">
      <p className="text-xs font-medium text-muted-foreground">{text.note}</p>
      <p className="whitespace-pre-wrap break-words text-sm">{item.note || text.noNote}</p>
      <Button variant="outline" size="sm" onClick={() => { update.reset(); setInvalid(false); setDraft(item.note); }}>{text.edit}</Button>
    </div> : <form className="space-y-3 border-t pt-3" onSubmit={event => {
      event.preventDefault();
      const parsed = campaignNoteSchema.safeParse({ note: draft });
      setInvalid(!parsed.success);
      if (parsed.success && !update.isPending) update.mutate(parsed.data.note);
    }}>
      <NoteField note={draft} onChange={setDraft} text={text} disabled={update.isPending} />
      {invalid && <p role="alert" className="text-sm text-destructive">{text.noteInvalid}</p>}
      {update.isError && <p role="alert" className="text-sm text-destructive">{saveError(update.error, text, text.noteFailed)}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={update.isPending}>{update.isPending ? text.saving : text.saveNote}</Button>
        <Button type="button" variant="outline" size="sm" disabled={update.isPending} onClick={() => setDraft(null)}>{text.cancel}</Button>
      </div>
    </form>}
  </li>;
}

export default function AdminCampaignLinks() {
  const { i18n } = useTranslation();
  const lang = i18n.language.startsWith("es") ? "es" : "en";
  const text = campaignCopy[lang];
  const client = useQueryClient();
  const [tags, setTags] = useState(initial);
  const [preset, setPreset] = useState("custom");
  const [generated, setGenerated] = useState<CampaignTags | null>(null);
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const [partner, setPartner] = useState("");
  const [placement, setPlacement] = useState("");
  const [invalidFields, setInvalidFields] = useState<string[]>([]);
  const [invalidNote, setInvalidNote] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const [external, setExternal] = useState({ name: "", partner: "", placement: "", url: "", note: "" });
  const [externalInvalid, setExternalInvalid] = useState(false);
  const [reportDates, setReportDates] = useState(() => ({
    startDate: dateValue(new Date(new Date().getFullYear(), new Date().getMonth(), 1)),
    endDate: dateValue(new Date()),
  }));
  const [environment, setEnvironment] = useState<"published" | "preview" | "legacy">("published");
  const [touch, setTouch] = useState<"first" | "last">("first");
  const before = cursors.at(-1);
  const library = useQuery<CampaignLinkPage, CampaignRequestError>({
    queryKey: [...libraryKey, filter, before],
    queryFn: ({ signal }) => campaignRequest("/search", "POST", { query: filter, before }, signal),
    retry: false,
    // Don't discard an in-place note draft on a focus-triggered reload failure.
    refetchOnWindowFocus: false,
  });
  const save = useMutation<CampaignLink, CampaignRequestError, CampaignTags & {
    note: string; name: string; partner: string; placement: string; origin: "generated";
  }>({
    mutationFn: values => campaignRequest("", "POST", values),
    onSuccess: () => {
      setNote("");
      setSearch(""); setFilter(""); setCursors([]);
      void client.invalidateQueries({ queryKey: libraryKey });
    },
  });
  const saveExternal = useMutation<CampaignLink, CampaignRequestError, {
    name: string; partner: string; placement: string; origin: "external"; url: string; note: string;
  }>({
    mutationFn: values => campaignRequest("", "POST", values),
    onSuccess: () => {
      setExternal({ name: "", partner: "", placement: "", url: "", note: "" });
      setSearch(""); setFilter(""); setCursors([]);
      void client.invalidateQueries({ queryKey: libraryKey });
    },
  });
  const saveApproved = useMutation<CampaignLink, CampaignRequestError, typeof USTORAGE_CAMPAIGNS[number]>({
    mutationFn: campaign => {
      const tags = externalCampaignTags(campaign.url);
      const common = { name: campaign.name, partner: "U-Storage", placement: campaign.placement, origin: campaign.origin };
      const body = campaign.origin === "external"
        ? { ...common, url: campaign.url, note: "" }
        : { ...common, ...(tags ?? {}), note: "" };
      return campaignRequest("/u-storage", "POST", body);
    },
    onSuccess: () => {
      setSearch(""); setFilter(""); setCursors([]);
      void client.invalidateQueries({ queryKey: libraryKey });
    },
  });
  const report = useMutation<CampaignReport, CampaignRequestError, {
    startDate: string; endDate: string; environment: "published" | "preview" | "legacy"; touch: "first" | "last";
  }>({ mutationFn: values => campaignRequest("/report", "POST", values) });

  function editTags(next: CampaignTags) {
    setTags(next); setGenerated(null); setInvalidFields([]); save.reset();
  }
  function find(value: string) { setFilter(value.trim()); setCursors([]); }

  return <main className="w-full min-w-0 space-y-6 pb-10">
    <header className="rounded-2xl border border-[#cadbd6] bg-[#eaf2ee] px-5 py-6 sm:px-8">
      <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-[#47736d]">Ruku / Marketing</p>
      <h1 className="text-3xl font-semibold tracking-tight text-[#173b3d]">{text.title}</h1>
      <p className="mt-2 text-sm text-[#496763]">{text.intro}</p>
      <Link href="/admin/dashboard/website-analytics" className="mt-4 inline-block text-sm font-medium text-[#275d59] underline underline-offset-4">{text.analytics}</Link>
    </header>
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-2">
      <Card className="min-w-0">
        <CardHeader><CardTitle>{text.generator}</CardTitle><CardDescription>{text.guide}</CardDescription></CardHeader>
        <CardContent className="space-y-5">
          <form className="space-y-4" noValidate onSubmit={event => {
            event.preventDefault();
            if (save.isPending) return;
            const result = campaignTagsSchema.safeParse(tags);
            if (!result.success) {
              setInvalidFields(result.error.issues.map(issue => String(issue.path[0])));
              return;
            }
            setInvalidFields([]); setGenerated(result.data);
          }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid min-w-0 gap-2 text-sm font-medium">{text.preset}
                <Select value={preset} disabled={save.isPending} onValueChange={key => {
                  setPreset(key);
                  const selected = campaignPresets.find(item => item.key === key);
                  if (selected) editTags({ ...tags, utmSource: selected.utmSource, utmMedium: selected.utmMedium });
                }}>
                  <SelectTrigger aria-label={text.preset}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="custom">{text.custom}</SelectItem>
                    {campaignPresets.map(item => <SelectItem key={item.key} value={item.key} data-platform-value={item.key}>{item[lang]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </label>
              <label className="grid min-w-0 gap-2 text-sm font-medium">{text.landing}
                <Select value={tags.landingPath} disabled={save.isPending} onValueChange={value => {
                  const landingPath = CAMPAIGN_DESTINATIONS.find(path => path === value);
                  if (landingPath) editTags({ ...tags, landingPath });
                }}>
                  <SelectTrigger aria-label={text.landing}><SelectValue /></SelectTrigger>
                  <SelectContent>{CAMPAIGN_DESTINATIONS.map(path =>
                    <SelectItem key={path} value={path} data-platform-value={path}>{campaignDestinations[path][lang]} · {path}</SelectItem>,
                  )}</SelectContent>
                </Select>
              </label>
              {fields.map((key, index) => <label key={key} className="grid min-w-0 gap-2 text-sm font-medium">
                {[text.source, text.medium, text.campaign, text.content, "utm_term"][index]}
                <Input value={tags[key] ?? ""} maxLength={120} autoComplete="off" required={key !== "utmContent" && key !== "utmTerm"}
                  aria-invalid={invalidFields.includes(key)} disabled={save.isPending}
                  placeholder={["newsletter", "email", lang === "es" ? "mudanzas-otono" : "autumn-moves", "main-button"][index]}
                  onChange={event => {
                    if (key === "utmSource" || key === "utmMedium") setPreset("custom");
                    editTags({ ...tags, [key]: event.target.value });
                  }} />
              </label>)}
              <label className="grid min-w-0 gap-2 text-sm font-medium">{text.linkName}
                <Input value={name} maxLength={120} autoComplete="off" onChange={event => setName(event.target.value)} />
              </label>
              <label className="grid min-w-0 gap-2 text-sm font-medium">{text.partner}
                <Input value={partner} maxLength={120} autoComplete="off" onChange={event => setPartner(event.target.value)} />
              </label>
              <label className="grid min-w-0 gap-2 text-sm font-medium">{text.placement}
                <Input value={placement} maxLength={120} autoComplete="off" onChange={event => setPlacement(event.target.value)} />
              </label>
            </div>
            <p className="text-xs text-muted-foreground">{text.privacy} · {CAMPAIGN_ORIGIN}</p>
            {invalidFields.length > 0 && <p role="alert" className="text-sm text-destructive">{text.invalid}</p>}
            <Button type="submit" disabled={save.isPending}>{text.generate}</Button>
          </form>
          {generated && <section className="space-y-3 rounded-xl border bg-muted/30 p-3 sm:p-4">
            <p role="status" className="text-sm font-semibold">{save.isSuccess ? text.saved : text.unsaved}</p>
            <CopyUrl key={buildCampaignUrl(generated)} url={save.data?.url ?? buildCampaignUrl(generated)} text={text} />
            {!save.isSuccess && <form className="space-y-3" onSubmit={event => {
              event.preventDefault();
              const parsed = campaignNoteSchema.safeParse({ note });
              setInvalidNote(!parsed.success);
              if (parsed.success && !save.isPending && !library.isError) save.mutate({
                ...generated, note: parsed.data.note, name: name.trim() || generated.utmCampaign,
                partner, placement: placement.trim() || generated.utmContent || generated.utmCampaign, origin: "generated",
              });
            }}>
              <NoteField note={note} onChange={value => { setNote(value); setInvalidNote(false); }} text={text} disabled={save.isPending} />
              {invalidNote && <p role="alert" className="text-sm text-destructive">{text.noteInvalid}</p>}
              {save.isError && <p role="alert" className="text-sm text-destructive">{saveError(save.error, text, text.saveFailed)}</p>}
              <Button type="submit" disabled={save.isPending || library.isError || library.isPending}>{save.isPending ? text.saving : text.save}</Button>
            </form>}
          </section>}
          <p className="border-t pt-4 text-sm text-muted-foreground">{text.generatorReportHint}</p>
        </CardContent>
      </Card>
      <Card className="min-w-0">
        <CardHeader><CardTitle>{text.library}</CardTitle><CardDescription>{text.libraryHint}</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); find(search); }}>
            <Input className="min-w-0 flex-1 basis-40" aria-label={text.filter} placeholder={text.filter} value={search}
              maxLength={CAMPAIGN_NOTE_LIMIT} autoComplete="off" onChange={event => setSearch(event.target.value)} />
            <Button type="submit" variant="outline">{text.search}</Button>
            {filter && <Button type="button" variant="ghost" onClick={() => { setSearch(""); find(""); }}>{text.clear}</Button>}
          </form>
          {library.isPending && <p role="status" className="text-sm text-muted-foreground">{text.loading}</p>}
          {library.isError && <div role="alert" className="space-y-2 rounded-lg border border-destructive/30 p-4 text-sm">
            <p>{saveError(library.error, text, text.failed)}</p>
            {!denied(library.error) && <Button variant="outline" size="sm" disabled={library.isFetching} onClick={() => void library.refetch()}>{text.retry}</Button>}
          </div>}
          {library.isSuccess && <>
            {library.data.links.length === 0 ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{filter ? text.noMatches : text.empty}</p>
              : <ul className="space-y-3">{library.data.links.map(item => <SavedLink key={item.id} item={item} text={text} />)}</ul>}
            {(before || library.data.next) && <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={!before} onClick={() => setCursors(current => current.slice(0, -1))}>{text.previous}</Button>
              <Button variant="outline" size="sm" disabled={!library.data.next} onClick={() => {
                if (library.data.next) setCursors(current => [...current, library.data.next!]);
              }}>{text.next}</Button>
            </div>}
          </>}
        </CardContent>
      </Card>
    </div>
    <div className="grid min-w-0 items-start gap-6 xl:grid-cols-2">
      <Card className="min-w-0">
        <CardHeader><CardTitle>{text.externalTitle}</CardTitle><CardDescription>{text.externalHint}</CardDescription></CardHeader>
        <CardContent>
          <form className="space-y-4" noValidate onSubmit={event => {
            event.preventDefault();
            const result = externalCampaignLinkSchema.safeParse({ ...external, origin: "external" });
            setExternalInvalid(!result.success);
            if (result.success && !saveExternal.isPending && !library.isError) saveExternal.mutate(result.data);
          }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="grid min-w-0 gap-2 text-sm font-medium">{text.linkName}<Input value={external.name} maxLength={120} onChange={event => setExternal({ ...external, name: event.target.value })} /></label>
              <label className="grid min-w-0 gap-2 text-sm font-medium">{text.partner}<Input value={external.partner} maxLength={120} onChange={event => setExternal({ ...external, partner: event.target.value })} /></label>
              <label className="grid min-w-0 gap-2 text-sm font-medium">{text.placement}<Input value={external.placement} maxLength={120} onChange={event => setExternal({ ...external, placement: event.target.value })} /></label>
              <label className="grid min-w-0 gap-2 text-sm font-medium sm:col-span-2">{text.exactUrl}
                <Input className="font-mono text-xs" value={external.url} onChange={event => setExternal({ ...external, url: event.target.value })} placeholder={`${CAMPAIGN_ORIGIN}/?utm_source=...`} />
              </label>
            </div>
            <NoteField note={external.note} onChange={value => setExternal({ ...external, note: value })} text={text} disabled={saveExternal.isPending} />
            <p className="text-xs text-muted-foreground">{text.externalPrivacy}</p>
            {externalInvalid && <p role="alert" className="text-sm text-destructive">{text.externalInvalid}</p>}
            {saveExternal.isError && <p role="alert" className="text-sm text-destructive">{saveError(saveExternal.error, text, text.externalSaveFailed)}</p>}
            <Button type="submit" disabled={saveExternal.isPending || library.isError || library.isPending}>{saveExternal.isPending ? text.saving : text.registerExternal}</Button>
          </form>
        </CardContent>
      </Card>
      <Card className="min-w-0">
        <CardHeader><CardTitle>{text.approvedTitle}</CardTitle><CardDescription>{text.approvedHint}</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {USTORAGE_CAMPAIGNS.map(campaign => <div key={campaign.url} className="space-y-2 rounded-lg border p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0"><h3 className="font-semibold">{campaign.name}</h3><p className="text-sm text-muted-foreground">
                {campaign.placement} · {campaign.origin === "external" ? text.externalOrigin : text.generatedOrigin}
              </p></div>
              <Button size="sm" variant="outline" disabled={saveApproved.isPending || library.isError || library.isPending}
                onClick={() => { saveApproved.reset(); saveApproved.mutate(campaign); }}>{text.registerApproved}</Button>
            </div>
            <Input aria-label={`${text.exactUrl}: ${campaign.name}`} value={campaign.url} readOnly className="font-mono text-xs" />
            {saveApproved.isError && saveApproved.variables?.url === campaign.url && <p role="alert" className="text-sm text-destructive">{saveError(saveApproved.error, text, text.approvedSaveFailed)}</p>}
            {saveApproved.isSuccess && saveApproved.variables?.url === campaign.url && <p role="status" className="text-sm text-[#275d59]">{text.approvedSaved}</p>}
          </div>)}
        </CardContent>
      </Card>
    </div>
    <Card className="min-w-0">
      <CardHeader><CardTitle>{text.reportTitle}</CardTitle><CardDescription>{text.reportCohort}</CardDescription></CardHeader>
      <CardContent className="space-y-5">
        <form className="flex flex-wrap items-end gap-3" onSubmit={event => {
          event.preventDefault();
          if (reportDates.startDate <= reportDates.endDate) report.mutate({ ...reportDates, environment, touch });
        }}>
          <label className="grid gap-2 text-sm font-medium">{text.startDate}<Input type="date" value={reportDates.startDate} onChange={event => setReportDates({ ...reportDates, startDate: event.target.value })} /></label>
          <label className="grid gap-2 text-sm font-medium">{text.endDate}<Input type="date" value={reportDates.endDate} onChange={event => setReportDates({ ...reportDates, endDate: event.target.value })} /></label>
          <label className="grid gap-2 text-sm font-medium">{text.environment}
            <Select value={environment} onValueChange={value => setEnvironment(value as typeof environment)}>
              <SelectTrigger aria-label={text.environment}><SelectValue /></SelectTrigger><SelectContent>
                <SelectItem value="published" data-platform-value="published">{text.published}</SelectItem><SelectItem value="preview" data-platform-value="preview">{text.preview}</SelectItem><SelectItem value="legacy" data-platform-value="legacy">{text.legacy}</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="grid gap-2 text-sm font-medium">{text.touch}
            <Select value={touch} onValueChange={value => setTouch(value as typeof touch)}>
              <SelectTrigger aria-label={text.touch}><SelectValue /></SelectTrigger><SelectContent>
                <SelectItem value="first" data-platform-value="first">{text.firstTouch}</SelectItem><SelectItem value="last" data-platform-value="last">{text.lastTouch}</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <Button type="submit" disabled={report.isPending || reportDates.startDate > reportDates.endDate}>{report.isPending ? text.loadingReport : text.runReport}</Button>
        </form>
        {reportDates.startDate > reportDates.endDate && <p role="alert" className="text-sm text-destructive">{text.dateRangeInvalid}</p>}
        {report.isError && <div role="alert" className="space-y-2 rounded-lg border border-destructive/30 p-4 text-sm">
          <p>{report.error.status === 503 ? text.reportSchemaUnavailable : saveError(report.error, text, text.reportFailed)}</p>
          {!denied(report.error) && <Button variant="outline" size="sm" onClick={() => report.mutate({ ...reportDates, environment, touch })}>{text.retry}</Button>}
        </div>}
        {report.isPending && <p role="status" className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{text.loadingReport}</p>}
        {report.isSuccess && <section className="space-y-4">
          <p className="text-xs text-muted-foreground">{text.reportTimezone}: {report.data.timezone} · {report.data.startDate} – {report.data.endDate} · {report.data.environment} · {report.data.touch}</p>
          {report.data.links.length === 0
            ? <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{text.reportEmpty}</p>
            : <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-muted/60 text-xs uppercase tracking-wide text-muted-foreground"><tr>
                {[text.linkName, text.visits, text.sessions, text.quotes, text.bookings, text.quoteRate, text.bookingRate, text.contactClicks].map(label => <th key={label} className="px-3 py-3 font-semibold">{label}</th>)}
              </tr></thead>
              <tbody>{report.data.links.map(row => <tr key={row.id} className="border-t align-top">
                <td className="max-w-[280px] px-3 py-3"><p className="font-medium">{row.name}</p><p className="break-all text-xs text-muted-foreground">{row.url}</p></td>
                <td className="px-3 py-3 tabular-nums">{row.visits}</td><td className="px-3 py-3 tabular-nums">{row.sessions}</td>
                <td className="px-3 py-3 tabular-nums">{row.submittedQuotes}</td><td className="px-3 py-3 tabular-nums">{row.bookings}</td>
                <td className="px-3 py-3 tabular-nums">{row.quoteConversion === null ? text.unavailableRate : `${row.quoteConversion.toLocaleString(lang, { maximumFractionDigits: 2 })}%`}</td>
                <td className="px-3 py-3 tabular-nums">{row.bookingConversion === null ? text.unavailableRate : `${row.bookingConversion.toLocaleString(lang, { maximumFractionDigits: 2 })}%`}</td>
                <td className="px-3 py-3 tabular-nums">{row.contactClicks}</td>
              </tr>)}</tbody>
            </table></div>}
          <div className="rounded-lg bg-muted/40 p-4">
            <h3 className="mb-2 text-sm font-semibold">{text.coverage}</h3>
            <p className="text-sm text-muted-foreground">{text.legacyQuotes}: <strong className="text-foreground">{report.data.coverage.legacyQuotes}</strong> · {text.unattributedQuotes}: <strong className="text-foreground">{report.data.coverage.unattributedQuotes}</strong> · {text.unmatchedSessions}: <strong className="text-foreground">{report.data.coverage.unmatchedSessions}</strong></p>
            {report.data.coverage.excludedQuotes !== undefined && <p className="mt-2 text-sm text-muted-foreground">
              {text.excludedQuotes}: {report.data.coverage.excludedQuotes} · {text.assistedQuotes}: {report.data.coverage.assistedQuotes} · {text.unavailableQuotes}: {report.data.coverage.unavailableQuotes} · {text.withoutSession}: {report.data.coverage.quotesWithoutRecordedSession}
            </p>}
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">{report.data.definitions.map((definition, index) => <li key={`${index}-${definition}`}>{definition}</li>)}</ul>
          <p className="text-xs text-muted-foreground">{text.reportInterpretation}</p>
        </section>}
      </CardContent>
    </Card>
  </main>;
}
