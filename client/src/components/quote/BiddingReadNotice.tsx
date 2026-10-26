export function BiddingReadNotice({ unavailable, spanish }: { unavailable?: boolean; spanish: boolean }) {
  if (!unavailable) return null;
  return <div role="status" className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
    {spanish
      ? "Las invitaciones y propuestas históricas están disponibles. Algunos datos de rondas, condiciones o evidencia de envío aún no están disponibles; no se infirió información ni se habilitaron acciones de licitación."
      : "Historical invitations and bids are available. Some round, terms or delivery evidence metadata is not yet available; no evidence was inferred and bidding actions were not enabled."}
  </div>;
}
