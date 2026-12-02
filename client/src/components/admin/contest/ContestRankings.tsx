import { useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Trophy } from "lucide-react";
import type { ContestData, ContestId, IndividualStanding, Standing } from "@shared/contest";
import { branchRankingRows, nextPosition } from "@shared/contestRecognition";

type ViewMode = ContestId | "individual";
type ContestRecord = ContestData["contests"][number];

const medals = ["#D4A017", "#9AA3A8", "#B0703C"];

function MedalCard({ rows, position, viewerId, spanish, onSelectDetails, detailAllowed, setRowRef, contestId, eligibility }: {
  rows: Standing[];
  position: number;
  viewerId: string;
  spanish: boolean;
  onSelectDetails: (row: Standing, contestId: ContestId) => void;
  detailAllowed: (row: Standing) => boolean;
  setRowRef: (key: string, node: HTMLElement | null) => void;
  contestId: ContestId | null;
  eligibility: (row: Standing) => string | null;
}) {
  const medal = medals[Math.min(position - 1, 2)] ?? medals[2];
  const mine = rows.some(row => row.userIds.includes(viewerId));
  const rankTitle = position === 1 ? (spanish ? "Primer lugar" : "First place")
    : position === 2 ? (spanish ? "Segundo lugar" : "Second place")
      : (spanish ? "Tercer lugar" : "Third place");
  return <article ref={node => rows.forEach(row => setRowRef(row.teamKey, node))}
    tabIndex={-1}
    className={`relative flex h-[310px] min-h-0 min-w-0 flex-col rounded-2xl border p-3 outline-none transition-transform duration-200 hover:-translate-y-0.5 focus-visible:ring-2 focus-visible:ring-[#293d34] sm:h-[330px] sm:p-4 ${position === 1 ? "md:order-2 md:-translate-y-2 md:hover:-translate-y-2.5" : position === 2 ? "md:order-1" : "md:order-3"} ${mine ? "ring-2 ring-[#843f24]" : ""}`}
    style={{ backgroundColor: medal, borderColor: medal }}>
    <div className="flex items-start justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <Trophy aria-hidden="true" className="h-5 w-5 shrink-0 text-[#293d34]" />
        <span className="truncate text-sm font-bold text-[#293d34]">{rankTitle} · #{position}</span>
      </div>
      {mine && <span className="shrink-0 rounded-full bg-[#293d34]/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-[#293d34]">{spanish ? "Tú" : "You"}</span>}
    </div>
    {rows.length ? <>
      <div className="mt-3 flex items-baseline justify-between gap-2 border-b border-[#293d34]/20 pb-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-[#293d34]">{rows.length > 1 ? (spanish ? "Empate" : "Shared rank") : (spanish ? "Puntos" : "Points")}</span>
        <span className="font-mono text-2xl font-bold tabular-nums leading-none text-[#293d34]">{rows[0].points}<span className="ml-1 text-[11px] font-semibold">{spanish ? "mudanzas" : "moves"}</span></span>
      </div>
      {rows.length > 1 && <p className="mt-1 text-[11px] font-semibold text-[#293d34]">{rows.length} {spanish ? "participantes empatados" : "tied participants"}</p>}
      <div role="region" tabIndex={0} className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-1 focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#293d34]" aria-label={spanish ? `${rows.length} participantes en la posición ${position}` : `${rows.length} participants at rank ${position}`}>
        <ul className="space-y-1.5">
          {rows.map(row => <li key={row.teamKey} className={`rounded-lg border border-[#293d34]/15 px-2.5 py-2 ${row.userIds.includes(viewerId) ? "bg-[#fff4eb]/75" : "bg-[#fffdf8]/55"}`}>
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="min-w-0">
                {contestId && detailAllowed(row)
                  ? <button type="button" onClick={() => onSelectDetails(row, contestId)} className="break-words text-left text-sm font-bold leading-tight text-[#293d34] hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#293d34]">{row.name}</button>
                  : <p className="break-words text-sm font-bold leading-tight text-[#293d34]">{row.name}</p>}
                {"tag" in row && <p className="mt-0.5 text-[11px] leading-tight text-[#293d34]/75">{(row as IndividualStanding).tag}</p>}
              </div>
              {row.userIds.includes(viewerId) && <span className="shrink-0 text-[10px] font-bold uppercase text-[#843f24]">{spanish ? "Tú" : "You"}</span>}
            </div>
            <p className="mt-1 text-[11px] leading-4 text-[#293d34]">{row.leads} {spanish ? "leads" : "leads"} · {row.conversion.toFixed(1)}%</p>
            {eligibility(row) && <p className="mt-0.5 break-words text-[10px] leading-4 text-[#293d34]/80">{eligibility(row)}</p>}
            <p className="mt-0.5 text-[11px] font-semibold"><Movement row={row} spanish={spanish} /></p>
          </li>)}
        </ul>
      </div>
    </> : <div className="flex flex-1 items-center justify-center">
      <p className="text-sm font-semibold text-[#293d34]">{spanish ? "Por ocupar" : "Open position"}</p>
    </div>}
  </article>;
}

function Movement({ row, spanish }: { row: Standing; spanish: boolean }) {
  if (row.change == null) return <span className="text-[#758078]">{spanish ? "Nuevo" : "New"}</span>;
  if (row.change === 0) return <span aria-label={spanish ? "Sin cambio" : "No movement"}>=</span>;
  return <span className={`inline-flex items-center gap-1 ${row.change > 0 ? "text-[#3d7656]" : "text-[#a14f36]"}`}>
    {row.change > 0 ? <ArrowUp aria-hidden="true" className="h-3.5 w-3.5" /> : <ArrowDown aria-hidden="true" className="h-3.5 w-3.5" />}
    {Math.abs(row.change)} {spanish ? "lug." : "pl."}
  </span>;
}

function ProgressMilestones({ report, spanish, mode, selectedContest }: {
  report: ContestData;
  spanish: boolean;
  mode: ViewMode;
  selectedContest?: ContestRecord;
}) {
  const branch = report.contests.find(item => item.id === "branches");
  const focusContest = mode === "individual" ? branch : selectedContest;
  if (!focusContest) return null;
  const goal = report.goal;
  const milestone40 = focusContest.settings.goal;
  const milestone60 = focusContest.settings.stretchGoal;
  const max = Math.max(1, milestone60);
  const progress = Math.min(100, goal.moves / max * 100);
  const prizeLevel = goal.moves >= milestone60 ? "stretch" : goal.moves >= milestone40 ? "base" : "inactive";
  const money = (amount: number) => new Intl.NumberFormat(spanish ? "es-MX" : "en-US", {
    style: "currency", currency: "MXN", maximumFractionDigits: 0,
  }).format(amount);
  const crowded = Math.abs(milestone60 - milestone40) / max < 0.24 || milestone40 / max < 0.24;
  const prizeDescription = (item: ContestRecord) =>
    `${item.settings.goal} ${spanish ? "mudanzas" : "moves"}: ${money(item.settings.prize)} · ${item.settings.stretchGoal} ${spanish ? "mudanzas" : "moves"}: ${money(item.settings.stretchPrize)}`;
  return <section className="rounded-2xl border border-[#d7ddd4] bg-[#f4f6ef] p-4 sm:p-5" aria-label={spanish ? "Avance de la meta compartida" : "Shared goal progress"}>
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-[.12em] text-[#667269]">{mode === "individual"
        ? (spanish ? "Avance compartido del equipo" : "Shared team progress")
        : `${spanish ? "Meta de" : "Goal for"} ${focusContest.name}`}</p>
        <p className="mt-1 font-mono text-3xl font-bold tabular-nums text-[#293d34]">{goal.moves}<span className="ml-2 text-sm font-medium text-[#69756e]">/ {milestone60} {spanish ? "mudanzas" : "moves"}</span></p></div>
      <div className="text-right"><p className="text-sm font-semibold text-[#40564a]">{mode === "individual"
          ? (spanish ? "Contexto colectivo · no es una posición individual" : "Team context · not an individual ranking")
          : prizeLevel === "stretch" ? (spanish ? "Nivel ampliado" : "Stretch level") : prizeLevel === "base" ? (spanish ? "Premio base activo" : "Base prize active") : (spanish ? "En progreso" : "In progress")}</p>
        <p className="mt-1 text-xs text-[#68736d]">{goal.daysLeft > 0 ? (spanish ? `${goal.daysLeft} días restantes` : `${goal.daysLeft} days left`) : (spanish ? "Reto cerrado" : "Challenge closed")}</p></div>
    </div>
    <div className="relative mt-5 h-3 rounded-full bg-[#dce4d9]" role="progressbar"
      aria-label={spanish ? `Avance de ${focusContest.name} hacia ${milestone60} mudanzas` : `${focusContest.name} progress toward ${milestone60} moves`}
      aria-valuemin={0} aria-valuemax={Math.max(1, milestone60)} aria-valuenow={Math.min(goal.moves, milestone60)}>
      <div className="h-full w-full origin-left rounded-full bg-[#d96d3b] transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${progress / 100})` }} />
      {[milestone40, milestone60].map((point, index) => <span key={`${point}-${index}`} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${Math.min(100, point / max * 100)}%` }}>
        <span className="block h-5 w-1 rounded bg-[#40564a]" />
      </span>)}
    </div>
    {crowded ? <div className="mt-3 grid gap-1 text-xs text-[#40564a] sm:grid-cols-2">
      <p>{milestone40} {spanish ? "mudanzas · premio base" : "moves · base prize"}: {money(focusContest.settings.prize)}</p>
      <p>{milestone60} {spanish ? "mudanzas · premio ampliado" : "moves · stretch prize"}: {money(focusContest.settings.stretchPrize)}</p>
    </div> : <div className="relative mt-3 h-12 text-[11px] font-semibold text-[#40564a]">
      {[milestone40, milestone60].map(point => <span key={point} className="absolute top-0 whitespace-nowrap" style={{
        left: `${Math.min(100, point / max * 100)}%`,
        transform: "translateX(-100%)",
      }}>{point} {spanish ? "mudanzas" : "moves"}{mode !== "individual" && <span className="block font-mono">{money(point === milestone40 ? focusContest.settings.prize : focusContest.settings.stretchPrize)}</span>}</span>)}
    </div>}
    {mode === "individual" ? <div className="mt-3 rounded-xl border border-[#dfe4dc] bg-[#fffdf8] p-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-[#526158]">{spanish ? "Premios de concursos por equipo · no individuales" : "Team-contest prizes · not individual prizes"}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{report.contests.map(item => <p key={item.id} className="rounded-lg bg-[#f4f6ef] p-2 text-xs text-[#536158]">
        <strong>{item.name}</strong><span className="block mt-1">{spanish ? "Base / ampliado" : "Base / stretch"}: {prizeDescription(item)}</span>
      </p>)}</div>
    </div> : <p className="mt-1 text-xs text-[#68736d]">{prizeLevel === "stretch" ? (spanish ? "Premio ampliado activo" : "Stretch prize active") : prizeLevel === "base" ? (spanish ? "Premio base activo" : "Base prize active") : (spanish ? "Los premios se activan al alcanzar la meta compartida." : "Prizes activate when the shared goal is reached.")}</p>}
  </section>;
}

export function ContestRankings({ report, viewerId, spanish, onSelectDetails, detailAllowed }: {
  report: ContestData;
  viewerId: string;
  spanish: boolean;
  onSelectDetails: (row: Standing, contestId: ContestId) => void;
  detailAllowed: (row: Standing) => boolean;
}) {
  const [mode, setMode] = useState<ViewMode>("branches");
  const rowRefs = useRef<Record<string, HTMLElement | null>>({});
  const individualRows = report.individuals ?? [];
  const selectedContest = report.contests.find(item => item.id === mode);
  const rows: Standing[] = mode === "individual" ? individualRows
    : mode === "branches" ? branchRankingRows(selectedContest?.rows ?? []) : (selectedContest?.rows ?? []);
  const current = rows.find(row => row.userIds.includes(viewerId));
  const podiumRanks = useMemo(() => [1, 2, 3].map(position => ({
    position,
    rows: rows.filter(row => row.points > 0 && row.rank === position),
  })), [rows]);
  const podiumKeys = useMemo(() => new Set(podiumRanks.flatMap(group => group.rows.map(row => row.teamKey))), [podiumRanks]);
  const lowerRows = rows.filter(row => !podiumKeys.has(row.teamKey));
  const isIndividual = mode === "individual";
  const setRowRef = (key: string, node: HTMLElement | null) => { rowRefs.current[key] = node; };
  const focusMine = () => {
    if (!current) return;
    rowRefs.current[current.teamKey]?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "center" });
    rowRefs.current[current.teamKey]?.focus({ preventScroll: true });
  };
  const guidance = current ? nextPosition(rows, current) : null;
  const eligibleLeaders = rows.filter(row => row.winner && row.eligible);
  const progressText = (row: Standing, settings?: ContestRecord["settings"]) => {
    if (isIndividual || !settings) return spanish ? "Reconocimiento, sin mínimo de elegibilidad" : "Recognition only; no eligibility threshold";
    if (row.eligibilityPending) return spanish ? "Requisitos por confirmar" : "Requirements pending confirmation";
    const leadProgress = settings.minLeads == null ? (spanish ? "Sin mínimo de leads" : "No lead minimum") : `${Math.min(row.leads, settings.minLeads)} ${spanish ? "de" : "of"} ${settings.minLeads} ${spanish ? "leads" : "leads"}`;
    const moveProgress = settings.minPoints == null ? (spanish ? "Sin mínimo de mudanzas" : "No move minimum") : `${Math.min(row.points, settings.minPoints)} ${spanish ? "de" : "of"} ${settings.minPoints} ${spanish ? "mudanzas" : "moves"}`;
    return `${leadProgress} · ${moveProgress}${row.eligible ? " ✓" : ""}`;
  };
  return <div className="space-y-4">
    <ProgressMilestones report={report} spanish={spanish} mode={mode} selectedContest={selectedContest} />
    <section className="overflow-hidden rounded-2xl border border-[#d7ddd4] bg-[#fffdf8]" aria-label={spanish ? "Reconocimiento de posiciones" : "Recognition standings"}>
      <header className="flex flex-col gap-3 border-b border-[#e0e4dd] bg-[#f4f6ef] p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div><h3 className="font-semibold">{isIndividual ? (spanish ? "Top referidores" : "Top referrers") : selectedContest?.name}</h3>
          <p className="mt-1 text-xs text-[#6a766e]">{isIndividual ? (spanish ? "Reconocimiento individual seguro, sin detalles de leads de compañeros." : "Safe individual recognition; teammates’ lead details stay private.") : (spanish ? "Empates comparten posición. Los mínimos pendientes se muestran por confirmar." : "Ties share a rank; pending minimums stay unconfirmed.")}</p>
          {selectedContest && <p className="mt-1 text-[11px] text-[#78837b]">{selectedContest.effectiveStart} – {selectedContest.effectiveEnd}{selectedContest.datesPending ? ` · ${spanish ? "Fechas pendientes" : "Dates pending"}` : ""}</p>}
          {isIndividual && <p className="mt-1 text-xs font-medium text-[#8b4629]">{report.contests.find(item => item.id === "branches")?.settings.individualPrize != null
            ? (spanish ? `Premio individual opcional configurado: ${new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(report.contests.find(item => item.id === "branches")!.settings.individualPrize!)}` : `Optional individual prize configured: ${new Intl.NumberFormat("en-US", { style: "currency", currency: "MXN", maximumFractionDigits: 0 }).format(report.contests.find(item => item.id === "branches")!.settings.individualPrize!)}`)
            : (spanish ? "Reconocimiento individual · sin premio configurado" : "Individual recognition · no prize configured")}</p>}</div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-[#cbd4cb] bg-[#fffdf8] p-1" role="group" aria-label={spanish ? "Vista de clasificación" : "Standings view"}>
            {(["branches", "call_center", "individual"] as const).map(value => <button key={value} type="button" onClick={() => setMode(value)} aria-pressed={mode === value}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition-opacity motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a55a37] ${mode === value ? "bg-[#405b49] text-white" : "text-[#40564a] hover:bg-[#edf1e9]"}`}>
              {value === "branches" ? (spanish ? "Sucursales" : "Branches") : value === "call_center" ? "Call center" : (spanish ? "Individual" : "Individual")}
            </button>)}
          </div>
          {current && <button type="button" onClick={focusMine} className="rounded-lg border border-[#cbd4cb] bg-[#fffdf8] px-3 py-2 text-xs font-semibold text-[#31463b] transition-colors hover:bg-[#f4f6ef] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a55a37]">
            {spanish ? "Encontrar mi posición" : "Find my ranking"}
          </button>}
        </div>
      </header>
      <div className="space-y-4 p-4 sm:p-5">
        {current ? <aside className="rounded-xl border border-[#e6c8b1] bg-[#fff4eb] p-4" aria-label={spanish ? "Tu posición" : "Your position"}>
          <div className="flex flex-wrap items-start justify-between gap-2"><div>
            <p className="text-xs font-semibold uppercase tracking-[.1em] text-[#8b4629]">{isIndividual ? (spanish ? "Tú" : "You") : (spanish ? "Tu sucursal" : "Your branch")}</p>
            <p className="mt-1 font-semibold text-[#713f29]">{current.name} · #{current.rank}</p>
            {isIndividual && "tag" in current && <p className="text-xs text-[#765b4b]">{(current as IndividualStanding).tag}</p>}
          </div><div className="font-mono text-right text-sm text-[#713f29]">{current.points} {spanish ? "mudanzas" : "moves"} · {current.leads} {spanish ? "leads" : "leads"}</div></div>
          <p className="mt-2 text-sm leading-5 text-[#765b4b]">{guidance
            ? (spanish ? `Con tus leads actuales: ${guidance.moves} ${guidance.moves === 1 ? "mudanza" : "mudanzas"} para alcanzar la posición #${guidance.rank}.` : `With your current leads: ${guidance.moves} ${guidance.moves === 1 ? "move" : "moves"} to reach position #${guidance.rank}.`)
            : rows.length === 1 ? (spanish ? "Eres la única posición por ahora." : "You are the only ranked entry for now.")
              : (spanish ? "Estás en la posición más alta; sigue así." : "You hold the highest position; keep it up.")}</p>
        </aside> : <aside className="rounded-xl border border-[#d7ddd4] bg-[#f8f8f2] p-4 text-sm text-[#536158]">{spanish ? "Aún no participas en esta vista. Tu posición aparecerá cuando haya actividad atribuida." : "You are not yet listed in this view. Your position appears when activity is attributed."}</aside>}
        {!isIndividual && <aside className="rounded-xl border border-[#d7ddd4] bg-[#f8f8f2] p-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-[#667269]">{spanish ? "Ganador elegible actual" : "Current eligible winner"}</p>
          {eligibleLeaders.length ? <p className="mt-1 font-semibold text-[#40564a]">{eligibleLeaders.map(row => row.name).join(" · ")}<span className="ml-2 text-xs font-normal">{spanish ? "·" : "·"} {selectedContest?.name}</span></p>
            : <p className="mt-1 text-sm text-[#68736d]">{spanish ? "Aún no hay ganador elegible; confirma los mínimos y la asignación." : "No eligible winner yet; confirm minimums and assignments."}</p>}
        </aside>}
        {podiumKeys.size === 0 && <div className="rounded-xl border border-dashed border-[#cbd4cb] bg-[#f8f8f2] px-4 py-3 text-center text-sm font-semibold text-[#40564a]">
          {spanish ? "Aún no hay mudanzas, ¡sé el primero!" : "No moves yet—be the first!"}
        </div>}
        <div className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-3 md:items-stretch" aria-label={spanish ? "Podio de tres posiciones" : "Three-position podium"}>
          {podiumRanks.map(group => <MedalCard key={group.position} rows={group.rows} position={group.position}
            viewerId={viewerId} spanish={spanish} onSelectDetails={onSelectDetails} detailAllowed={detailAllowed}
            setRowRef={setRowRef} contestId={isIndividual ? null : mode}
            eligibility={row => isIndividual ? null : progressText(row, selectedContest?.settings)} />)}
        </div>
        {lowerRows.length > 0 ? <ol className="divide-y divide-[#e6e9e2] overflow-hidden rounded-xl border border-[#dfe4dc]">
          {lowerRows.map(row => {
            const mine = row.userIds.includes(viewerId);
            const canOpen = !isIndividual && detailAllowed(row);
            const teamContest = selectedContest;
            const nameControl = canOpen ? <button type="button" onClick={() => onSelectDetails(row, mode as ContestId)} className="min-w-0 break-words text-left font-semibold text-[#34483e] hover:underline focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#a55a37]">{row.name}</button> : <span className="min-w-0 break-words font-semibold text-[#34483e]">{row.name}</span>;
            return <li key={row.teamKey} ref={node => { rowRefs.current[row.teamKey] = node; }} tabIndex={-1}
              className={`grid min-w-0 grid-cols-[2.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-3 py-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#a55a37] sm:grid-cols-[2.5rem_minmax(0,1fr)_5rem_5rem_5.5rem_5rem] ${mine ? "bg-[#fff4eb]" : "bg-[#fffdf8]"}`}>
              <span aria-label={spanish ? `Posición ${row.rank}` : `Rank ${row.rank}`} className="font-mono text-sm font-semibold text-[#53685c]">#{row.rank}</span>
              <div className="min-w-0">{nameControl}{mine && <span className="ml-2 rounded-full bg-[#f3dfcf] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#843f24]">{spanish ? "Tú" : "You"}</span>}
                {isIndividual && "tag" in row && <p className="mt-0.5 text-xs text-[#68736d]">{(row as IndividualStanding).tag}</p>}
                {!isIndividual && <p className="mt-1 text-[11px] text-[#68736d]">{progressText(row, teamContest?.settings)}{row.eligibilityPending && <span className="ml-1">{spanish ? "· pendiente" : "· pending"}</span>}</p>}
              </div>
              <div className="col-span-2 grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 sm:contents">
                <span data-contest-metric className="flex min-w-0 justify-between gap-2 text-xs sm:block"><span className="sm:block">{spanish ? "Puntos" : "Points"}</span><strong className="shrink-0 font-mono">{row.points}</strong></span>
                <span data-contest-metric className="flex min-w-0 justify-between gap-2 text-xs sm:block"><span className="sm:block">{spanish ? "Leads" : "Leads"}</span><strong className="shrink-0 font-mono">{row.leads}</strong></span>
                <span data-contest-metric className="flex min-w-0 justify-between gap-2 text-xs sm:block"><span className="sm:block">{spanish ? "Conversión" : "Conversion"}</span><strong className="shrink-0 font-mono">{row.conversion.toFixed(1)}%</strong></span>
                <span data-contest-metric className="flex min-w-0 justify-between gap-2 text-xs sm:block"><span className="sm:block">{spanish ? "Movimiento" : "Movement"}</span><strong className="shrink-0 font-mono"><Movement row={row} spanish={spanish} /></strong></span>
              </div>
            </li>;
          })}
        </ol> : rows.length === 0 ? <p className="rounded-lg bg-[#f8f8f2] p-4 text-sm text-[#6a766e]">{spanish ? "Aún no hay posiciones disponibles." : "No standings are available yet."}</p> : null}
        {isIndividual && (report.individualCoverage === "unavailable" || !report.individuals) && <p role="status" className="rounded-lg border border-[#d8d1bd] bg-[#faf6e9] p-3 text-xs text-[#62573d]">{spanish ? "El reconocimiento individual no está disponible en esta foto histórica." : "Individual recognition is unavailable for this historical photo."}</p>}
      </div>
      <p className="border-t border-[#e0e4dd] p-4 text-xs leading-5 text-[#6a766e]">{spanish ? "Los detalles de leads se limitan a tus propias filas o a las permitidas por tu rol. Las posiciones se basan en evidencia disponible." : "Lead details are limited to your own rows or those allowed by your role. Standings reflect available evidence."}</p>
    </section>
  </div>;
}
