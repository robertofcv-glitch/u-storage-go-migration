export function replyQualityWarnings(result) {
  const warnings = [];
  if ((result.functionalStatus ?? result.status) !== "PASS" || !result.message) return warnings;
  const response = String(result.response || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/hubo un problema al agregar|problem adding|issue adding|could not add|no pude agregar/.test(response)) {
    warnings.push("Misleading failure warning: inventory checks passed, but the reply says adding items failed.");
  }
  const claimedAddition = response.split(/[.!?\n]/).some(clause =>
    !/\b(?:no|not|never|didn't|haven't|couldn't)\b/.test(clause)
    && /\b(?:i (?:have |just )?added|i've added|agregue|he agregado|anadi|inclui)\b/.test(clause));
  if (!result.additions?.length && claimedAddition) {
    warnings.push("Misleading success claim: reply says items were added, but no additions were returned.");
  }
  return warnings;
}
