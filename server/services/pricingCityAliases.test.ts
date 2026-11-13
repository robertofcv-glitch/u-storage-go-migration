import test from "node:test";
import assert from "node:assert/strict";
import { pricingCityAlias } from "./pricingCityAliases";

test("CDMX abbreviations resolve without mistaking street names for the city", () => {
  for (const address of ["CDMX", "Mexico City", "Ciudad de México",
    "Av. Insurgentes Sur 1831, Guadalupe Inn, Alvaro Obregon, 01020 CDMX"]) {
    assert.equal(pricingCityAlias(address, "MX"), "Ciudad de México");
  }
  assert.equal(pricingCityAlias("Calle CDMX 12, Puebla, México", "MX"), undefined);
  assert.equal(pricingCityAlias("CDMX", "CO"), undefined);
});

test("approved Nezahualcóyotl municipality evidence uses CDMX tariffs", () => {
  for (const origin of [
    "Calle 7, Agrícola Pantitlán, Ciudad Nezahualcóyotl, Méx., México",
    "Nezahualcóyotl", "Ciudad de Nezahualcoyotl",
    "Calle 7,  NEZAHUALCOYOTL , Estado de México, México",
  ]) assert.equal(pricingCityAlias(origin, "MX"), "Ciudad de México");
  assert.equal(pricingCityAlias("Nezahualcóyotl"), "Ciudad de México");
  assert.equal(pricingCityAlias("Nezahualcóyotl", " mx "), "Ciudad de México");
  for (const origin of [
    "Calle Nezahualcóyotl 10, Puebla, México", "Agrícola Pantitlán",
    "Toluca, México", "Nezahualcoyotl Norte",
    "Calle Nezahualcóyotl, Guadalajara, México", "",
  ]) assert.equal(pricingCityAlias(origin, "MX"), undefined);
  assert.equal(pricingCityAlias("Nezahualcóyotl", "CO"), undefined);
});

test("Estado de México shares current CDMX pricing without treating the country as the state", () => {
  for (const origin of [
    "Calle de prueba 10, Naucalpan de Juárez, Estado de México, México",
    "Calle de prueba 10, Ecatepec de Morelos, Méx., México",
    "Toluca, Edo. de Méx., México",
    "Tlalnepantla de Baz, Edo. Mex., México",
    "Huixquilucan, EDOMEX, México",
    "Atizapán de Zaragoza, México, México",
    "Naucalpan, Mexico, Mexico",
    "Naucalpan, State of Mexico, Mexico",
    "Toluca, Mexico State, MX",
    "Estado de México", "Méx.", "MX-MEX",
  ]) {
    assert.equal(pricingCityAlias(origin, "MX"), "Ciudad de México", origin);
    assert.equal(pricingCityAlias(origin), "Ciudad de México", origin);
    assert.equal(pricingCityAlias(origin, "CO"), undefined, origin);
  }
  for (const origin of [
    "México", "Mexico", "Guadalajara, Jalisco, México", "Puebla, Puebla, México",
    "Calle Estado de México 12, Puebla, México",
    "Av. México 100, Monterrey, Nuevo León, México",
    "Calle Mexicali 10, Tijuana, Baja California, México",
  ]) assert.equal(pricingCityAlias(origin, "MX"), undefined, origin);
});
