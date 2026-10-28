import { useEffect, useState } from "react";

/** Variant identity is session evidence, not a persisted capacity measurement. */
export function useStorageReferenceVariant(scope: string, area: number | null, height: number | null) {
  const [choice, setChoice] = useState<{ scope: string; key: string; area: number | null; height: number | null } | null>(null);
  const valid = choice?.scope === scope && choice.area === area && choice.height === height;
  useEffect(() => {
    if (!valid) setChoice(null);
  }, [valid, scope, area, height]);
  return {
    selectedVariant: valid ? choice.key : null,
    selectVariant: (key: string, nextArea: number | null, nextHeight: number | null) =>
      setChoice({ scope, key, area: nextArea, height: nextHeight }),
    clearVariant: () => setChoice(null),
  };
}
