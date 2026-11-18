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
  campaignTagsSchema, type CampaignLink, type CampaignLinkPage, type CampaignTags,
} from "@shared/campaignLinks";
import { campaignCopy, campaignDestinations, campaignPresets } from "./campaignLinksCopy";

type Copy = typeof campaignCopy.en;
const libraryKey = [CAMPAIGN_API] as const;
const fields = ["utmSource", "utmMedium", "utmCampaign", "utmContent"] as const;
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
function denied(error: CampaignRequestError | null) { return error?.status === 401 || error?.status === 403; }
function saveError(error: CampaignRequestError | null, text: Copy, fallback: string) {
  return denied(error) ? text.denied : error?.status === 503 ? text.unavailable : fallback;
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
    <h3 className="break-words font-semibold">{item.utmCampaign}</h3>
    <div className="flex flex-wrap gap-x-4 gap-y-1 break-all text-sm text-muted-foreground">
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
  const [invalidFields, setInvalidFields] = useState<string[]>([]);
  const [invalidNote, setInvalidNote] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  const before = cursors.at(-1);
  const library = useQuery<CampaignLinkPage, CampaignRequestError>({
    queryKey: [...libraryKey, filter, before],
    queryFn: ({ signal }) => campaignRequest("/search", "POST", { query: filter, before }, signal),
    retry: false,
    // Don't discard an in-place note draft on a focus-triggered reload failure.
    refetchOnWindowFocus: false,
  });
  const save = useMutation<CampaignLink, CampaignRequestError, CampaignTags & { note: string }>({
    mutationFn: values => campaignRequest("", "POST", values),
    onSuccess: () => {
      setNote("");
      setSearch(""); setFilter(""); setCursors([]);
      void client.invalidateQueries({ queryKey: libraryKey });
    },
  });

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
                {[text.source, text.medium, text.campaign, text.content][index]}
                <Input value={tags[key] ?? ""} maxLength={120} autoComplete="off" required={key !== "utmContent"}
                  aria-invalid={invalidFields.includes(key)} disabled={save.isPending}
                  placeholder={["newsletter", "email", lang === "es" ? "mudanzas-otono" : "autumn-moves", "main-button"][index]}
                  onChange={event => {
                    if (key === "utmSource" || key === "utmMedium") setPreset("custom");
                    editTags({ ...tags, [key]: event.target.value });
                  }} />
              </label>)}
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
              if (parsed.success && !save.isPending && !library.isError) save.mutate({ ...generated, note: parsed.data.note });
            }}>
              <NoteField note={note} onChange={value => { setNote(value); setInvalidNote(false); }} text={text} disabled={save.isPending} />
              {invalidNote && <p role="alert" className="text-sm text-destructive">{text.noteInvalid}</p>}
              {save.isError && <p role="alert" className="text-sm text-destructive">{saveError(save.error, text, text.saveFailed)}</p>}
              <Button type="submit" disabled={save.isPending || library.isError || library.isPending}>{save.isPending ? text.saving : text.save}</Button>
            </form>}
          </section>}
          <p className="border-t pt-4 text-sm text-muted-foreground">{text.report}</p>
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
  </main>;
}
