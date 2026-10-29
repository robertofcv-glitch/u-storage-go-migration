import type { AncillaryService } from "@shared/ancillaryServices";

export const normalizeEvidence = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
// Only grammatical inflections of configured labels, never a hardcoded service synonym list.
const words = (text: string) => normalizeEvidence(text).replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/)
  .map(word => word.endsWith("xes") ? word.slice(0, -2) : word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word);
const ignored = new Set(["additional", "adicional", "service", "servicio", "de", "del", "the", "and", "y"]);
const label = (text: string) => words(text).filter(word => !ignored.has(word)).join(" ");
const text = (value: string) => ` ${words(value).join(" ")} `;
const includesLabel = (message: string, name: string) => !!label(name) &&
  ` ${words(message).filter(word => !ignored.has(word)).join(" ")} `.includes(` ${label(name)} `);

export function referencesService(message: string, service: AncillaryService, catalog: AncillaryService[]) {
  const labels = [service.name, service.nameEs];
  // An item can identify its parent only when no other service uses that label.
  labels.push(...(service.items || []).flatMap(item => [item.name, item.nameEs]).filter(name =>
    !catalog.some(other => other.id !== service.id && (other.items || []).some(item =>
      [item.name, item.nameEs].some(otherName => label(name) === label(otherName))))));
  return labels.some(name => includesLabel(message, name) && !catalog.some(other => other.id !== service.id &&
    [other.name, other.nameEs].some(otherName => label(name) === label(otherName))));
}

export function explicitSingleOffer(message: string, service: AncillaryService, catalog: AncillaryService[]) {
  if (!/[?¿]/.test(message) || /\b(or|o)\b/.test(normalizeEvidence(message))) return false;
  const offers = message.split(/[.!;\n]/).filter(clause =>
    /\b(would you like|do you want|shall i add|should i add|quieres|deseas|te gustaria)\b/.test(normalizeEvidence(clause)));
  // A bare "yes" cannot choose among offers, even when they occur in separate sentences.
  return offers.length === 1 && referencesService(offers[0], service, catalog) &&
    catalog.filter(candidate => referencesService(message, candidate, catalog)).length === 1;
}

export function hasItemQuantity(message: string, item: { name: string; nameEs: string }, quantity: number) {
  const numberWords: Record<number, string[]> = {
    1: ["one", "un", "una", "uno"], 2: ["two", "dos"], 3: ["three", "tres"], 4: ["four", "cuatro"],
    5: ["five", "cinco"], 6: ["six", "seis"], 7: ["seven", "siete"], 8: ["eight", "ocho"],
    9: ["nine", "nueve"], 10: ["ten", "diez"],
  };
  const q = `(?:${[String(quantity), ...(numberWords[quantity] || [])].map(value => words(value).join(" ")).join("|")})`;
  return [item.name, item.nameEs].some(name => {
    const itemLabel = words(name).join(" ");
    if (!itemLabel) return false;
    // Quantity must be adjacent to THIS item's configured label, not merely somewhere in the message.
    return new RegExp(` (?:${q} (?:x )?${itemLabel}|${itemLabel} (?:to |a )${q}) `).test(text(message));
  });
}
