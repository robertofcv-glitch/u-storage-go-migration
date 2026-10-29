import assert from "node:assert/strict";
import test from "node:test";
import { finiteQuantity, formatAmount, formatQuantity, presentationNumberFormatter } from "./numberPresentation";

for (const locale of ["es-MX", "en-US"]) {
  test(`quantities round for ${locale} without mutating sources`, () => {
    const cases: [unknown, string][] = [
      [6.6000000000000005, "6.6"], [6.678, "6.68"], ["6.678", "6.68"],
      [9.999, "10"], [1.005, "1.01"], [-1.005, "-1.01"], [0, "0"],
      ["0", "0"], [12, "12"], [6.5, "6.5"], [-0.00001, "0"], [" 12.345 ", "12.35"],
      ["1e-2", "0.01"], [1234.567, "1,234.57"],
    ];
    for (const [input, output] of cases) assert.equal(formatQuantity(input, locale), output);
    const source = { area: 6.6000000000000005, volume: "6.678", code: "006.678" };
    const before = structuredClone(source);
    formatQuantity(source.area, locale); formatQuantity(source.volume, locale);
    assert.deepEqual(source, before);
    assert.equal(formatAmount(6, locale), "6.00");
    assert.equal(formatAmount(6.678, locale), "6.68");
    assert.equal(presentationNumberFormatter(locale, { maximumFractionDigits: 8 }).format(6.678), "6.68");
    assert.equal(presentationNumberFormatter(locale, { maximumFractionDigits: 1 }).format(6.678), "6.7");
  });
  test(`missing and invalid values remain explicitly unavailable for ${locale}`, () => {
    for (const value of [null, undefined, "", " ", "NaN", NaN, Infinity, -Infinity, "Infinity", "6.7m", "1,234", true, false, [], {}, "0x10"]) {
      assert.equal(finiteQuantity(value), null);
      assert.equal(formatQuantity(value, locale), "—");
      assert.equal(formatAmount(value, locale), "—");
    }
  });
}
