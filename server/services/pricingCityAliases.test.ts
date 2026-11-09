import test from "node:test";
import assert from "node:assert/strict";
import { pricingCityAlias } from "./pricingCityAliases";

test("only approved Mexican Nezahualcóyotl municipality evidence uses CDMX tariffs", () => {
  for (const origin of [
    "Calle 7, Agrícola Pantitlán, Ciudad Nezahualcóyotl, Méx., México",
    "Nezahualcóyotl", "Ciudad de Nezahualcoyotl",
    "Calle 7,  NEZAHUALCOYOTL , Estado de México, México",
  ]) assert.equal(pricingCityAlias(origin, "MX"), "Ciudad de México");
  assert.equal(pricingCityAlias("Nezahualcóyotl"), "Ciudad de México");
  assert.equal(pricingCityAlias("Nezahualcóyotl", " mx "), "Ciudad de México");
  for (const origin of [
    "Calle Nezahualcóyotl 10, Puebla, México", "Agrícola Pantitlán",
    "Toluca, Estado de México, México", "Nezahualcoyotl Norte",
    "Calle Nezahualcóyotl, Guadalajara, México", "",
  ]) assert.equal(pricingCityAlias(origin, "MX"), undefined);
  assert.equal(pricingCityAlias("Nezahualcóyotl", "CO"), undefined);
});
