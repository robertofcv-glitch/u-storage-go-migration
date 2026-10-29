import type { AiCreateRequest, AiCreateResponse } from "../aiProvider";

export type ClaraInventoryItem = {
  name: string; room: string; category: string; quantity: number;
  estimatedWeightKg?: number; estimatedVolumeM3?: number;
};
export type ClaraReply = {
  ancillaryChanges?: unknown;
  message?: string;
  newItems?: ClaraInventoryItem[];
  removeItems?: "all" | Array<{ name: string }>;
  truckRecommendation?: {
    totalWeightKg: number; recommendedTruck: string; truckCount: number;
    includedMovers: number; estimatedHours: number;
  } | null;
  estimatedCost?: { low: number; high: number; currency: string } | null;
  isComplete?: boolean;
};

const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// Be conservative: an empty array is a valid conversational outcome. Only a
// concrete addition request accompanied by a false success claim proves a gap.
export function hasMissingAddition(message: string, reply: ClaraReply, itemNames: string[] = []): boolean {
  if (reply.newItems?.length) return false;
  const input = normalize(message);
  if (/\b(?:correct|correction|corrige|corregir|same|mismas?|mismos?|already|ya anot|negative|negativa?|zero|cero)\b|-\s*\d|\b0\s+\w/.test(input)) return false;
  const clauses = input.split(/[.;!?]|\b(?:but|pero)\b/);
  const concreteAddition = clauses.some(clause => {
    if (/\b(?:no|not|never|don't|do not|dont|remove|delete|elimina|quita|borra|sin|without|maybe|perhaps|tal vez)\b/.test(clause)) return false;
    if (/\b(?:no se|not sure|don't know|something|algo|aclar|clarif|pregunta|question)\b/.test(clause)) return false;
    const directive = /\b(?:add|agrega|agregue|anade|incluye|pon|mete|tengo|i have|hay)\b/.test(clause);
    const concrete = /\b(?:chairs?|sillas?|tables?|mesas?|boxes?|cajas?|sofas?|beds?|camas?|desk|escritorio|refrigerator|refrigerador|fridge|lavadora|washer|armario|closet|television)\b/.test(clause)
      || itemNames.some(name => name.trim() && clause.includes(normalize(name)));
    return directive && concrete;
  });
  const replyClauses = normalize(reply.message || "").split(/[.;!?\n]/);
  const claimsAdded = replyClauses.some(clause =>
    !/\b(?:no|not|never|haven't|didn't|couldn't|unable)\b/.test(clause)
    && /\b(?:added|agregue|agregamos|anadi|inclui|he agregado|he anadido|have added)\b/.test(clause));
  return concreteAddition && claimsAdded;
}

export async function createClaraReply(options: {
  request: AiCreateRequest;
  create: (request: AiCreateRequest) => Promise<AiCreateResponse>;
  message: string;
  isSpanish: boolean;
  itemNames?: string[];
  normalizeItems: (items: ClaraInventoryItem[]) => ClaraInventoryItem[];
}): Promise<ClaraReply> {
  const parse = (response: AiCreateResponse): ClaraReply => {
    const reply: ClaraReply = JSON.parse(response.choices[0]?.message.content || "{}");
    return { ...reply, newItems: options.normalizeItems(reply.newItems || []) };
  };
  const initial = parse(await options.create(options.request));
  if (!hasMissingAddition(options.message, initial, options.itemNames)) return initial;
  try {
    const recovered = parse(await options.create({
      ...options.request,
      messages: [
        ...options.request.messages,
        { role: "assistant", content: JSON.stringify(initial) },
        { role: "user", content: "Your reply claimed items were added but newItems was empty. Return corrected JSON for my actual request. Include additions only if valid; preserve any necessary removals for replacements. If clarification is needed, ask instead of claiming success." },
      ],
    }));
    // Adopt the entire recovered transaction, never mix its prose/additions
    // with stale removals or completion metadata from the first response.
    if (!hasMissingAddition(options.message, recovered, options.itemNames)) return recovered;
  } catch (error) {
    if (typeof (error as any)?.code === "string" && (error as any).code.startsWith("QUOTE_BUDGET_")) throw error;
    // A failed recovery must not leave a success claim or partial mutations.
  }
  return {
    message: options.isSpanish
      ? "No pude agregar los artículos solicitados. Tu inventario no se modificó. Puedes usar el selector visual para agregarlos manualmente."
      : "I could not add the requested items. Your inventory was not changed. You can use the visual picker to add them manually.",
    newItems: [], removeItems: [], isComplete: false,
    truckRecommendation: null, estimatedCost: null,
  };
}
