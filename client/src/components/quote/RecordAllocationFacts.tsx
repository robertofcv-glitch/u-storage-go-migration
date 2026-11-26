import { RecordFacts, type RecordSource } from "./QuoteRecordFacts";

type Source<T> = { state: string; data: T | null };
export function RecordAllocationFacts({ selection, rosters, loading, failed, lang }: {
  selection?: Source<RecordSource>; rosters?: Source<RecordSource[]>; loading: boolean; failed: boolean; lang: "es" | "en";
}) {
  const t = (es: string, en: string) => lang === "es" ? es : en;
  const missing = t("No documentado", "Not documented");
  const notice = (source?: Source<unknown>) => loading
    ? <p role="status">{t("Cargando evidencia de asignación…", "Loading allocation evidence…")}</p>
    : failed || source?.state === "unavailable" ? <p role="alert">{t("No se pudo verificar esta evidencia de asignación.", "This allocation evidence could not be verified.")}</p>
    : source?.state === "restricted" ? <p className="text-sm">{t("La consulta de la plantilla requiere permiso de lectura de servicios. No se muestran credenciales.", "Reading the roster requires service-read permission. Credentials are not shown.")}</p> : null;
  return <div className="space-y-4" data-testid="record-allocation-facts">
    <h3 className="font-semibold">{t("Selección guardada de unidades · no es reserva", "Saved vehicle selection · not a reservation")}</h3>
    {notice(selection) || <RecordFacts source={selection?.data} lang={lang} fields={[
      ["version", "Versión de selección", "Selection version"], ["vehicleIds", "Unidades · referencias", "Vehicles · references"],
      ["moverProfileId", "Mover · referencia", "Mover · reference"], ["startsAt", "Inicio de ventana guardada", "Saved window start"], ["endsAt", "Fin de ventana guardada", "Saved window end"],
      ["reason", "Motivo de selección", "Selection reason"], ["actorId", "Autor de selección", "Selection actor"], ["at", "Selección registrada", "Selection recorded"],
    ]} />}
    <h3 className="font-semibold">{t("Personal por función y vehículo", "Personnel by function & vehicle")}</h3>
    {notice(rosters) || (rosters?.data?.length ? rosters.data.map(row => <div key={row.assignmentId} className="space-y-3">
      <RecordFacts source={row} lang={lang} fields={[["assignmentId", "Asignación · referencia", "Assignment · reference"], ["version", "Versión de plantilla", "Roster version"],
        ["confirmedAt", "Plantilla confirmada", "Roster confirmed"], ["confirmedBy", "Autor de confirmación", "Confirmation actor"]]} />
      {(["draft", "confirmed"] as const).map(kind => <div key={kind} className="space-y-2">
        <h4 className="text-sm font-semibold">{kind === "draft" ? t("Borrador guardado · no confirmado", "Saved draft · not confirmed") : t("Última plantilla confirmada · antecedente", "Last confirmed roster · recorded evidence")}</h4>
        {row[kind]?.length ? row[kind].map((person: RecordSource, index: number) => <RecordFacts key={index} source={{
          ...person, function: person.function === "driver" ? t("Conductor", "Driver") : person.function === "helper" ? t("Ayudante", "Helper") : person.function,
        }} lang={lang} fields={[["crewId", "Persona · referencia", "Person · reference"], ["vehicleId", "Vehículo asignado", "Assigned vehicle"], ["function", "Función explícita", "Explicit function"]]} />) : <p className="text-sm">{missing}</p>}
      </div>)}
    </div>) : <p className="text-sm">{missing}</p>)}
  </div>;
}
