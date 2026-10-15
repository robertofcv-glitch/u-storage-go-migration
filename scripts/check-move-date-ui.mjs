import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { chromium } from "playwright";

// Anonymous UI only: never advance the wizard or submit a quote.
const baseURL = process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const executablePath = existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined;
const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
mkdirSync("generated-artifacts", { recursive: true });
try {
  for (const width of [1280, 375, 320]) {
    for (const language of ["es", "en"]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      // Stable future dates, including past-date disabling and year boundaries.
      await page.clock.install({ time: new Date(2030, 9, 14, 12) });
      await page.goto(`${baseURL}/quote`);
      await page.addStyleTag({ content: "#replit-dev-banner { display: none !important; }" });
      if (language === "en") {
        await page.getByRole("button", { name: /^(Toggle Language\s*)?ES$/ }).filter({ visible: true }).click();
      }
      const spanish = language === "es";
      const trigger = page.getByTestId("button-move-availability-calendar");
      const calendar = page.locator(".move-booking-calendar");
      const from = page.getByTestId("move-date-from");
      const to = page.getByTestId("move-date-to");
      const guidance = page.getByTestId("move-date-guidance");
      const confirm = page.getByTestId("button-move-date-confirm");
      const single = page.getByTestId("button-move-date-single");
      const day = date => calendar.locator(`td[data-day="${date}"] button`);
      const click = date => day(date).click();
      const assertSelectedDays = async (start, end, count) => {
        assert.equal(await day(start).getAttribute(end ? "data-range-start" : "data-selected-single"), "true");
        if (end) assert.equal(await day(end).getAttribute("data-range-end"), "true");
        assert.equal(await calendar.locator('td[data-selected="true"] button').count(), count);
      };
      const assertText = async (locator, expected) => assert.match(await locator.innerText(), expected);
      const assertFits = async locator => assert.equal(await locator.evaluate(el => {
        const box = el.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth;
      }), true, `${language} layout must fit at ${width}px`);
      const reopen = async () => {
        await page.keyboard.press("Escape");
        await trigger.click();
      };

      // Open via keyboard; endpoint summaries are not editable inputs.
      await trigger.focus();
      await page.keyboard.press("Enter");
      await assertText(from, spanish ? /Desde/i : /From/i);
      await assertText(to, spanish ? /Hasta/i : /To/i);
      assert.equal(await from.locator("input").count(), 0);
      assert.equal(await to.locator("input").count(), 0);
      assert.match(await from.innerText(), spanish ? /inicio|inicial/i : /start/i);
      assert.match(await to.innerText(), spanish ? /fin|final/i : /end/i);
      assert.equal(await guidance.getAttribute("aria-live"), "polite");
      assert.equal(await day("2030-10-13").isDisabled(), true);
      assert.equal(await day("2030-10-14").isEnabled(), true);
      await assertFits(from);
      await assertFits(to);

      await click("2030-10-14");
      await assertSelectedDays("2030-10-14", null, 1);
      await assertText(from, /14.*2030/);
      await assertText(guidance, spanish
        ? /Ahora toca otro día para completar tu rango — máximo 14 días\./
        : /another day.*14 days/i);
      await assertText(to, spanish ? /pendiente|selecciona|elige/i : /pending|select|choose/i);
      assert.equal(await confirm.count(), 0);
      await assertText(single, spanish ? /^Usar solo el 14 de octubre$/ : /^Use only October 14$/);
      const positions = await guidance.evaluate(el => ({
        guidance: el.getBoundingClientRect().top,
        calendar: document.querySelector(".move-booking-calendar").getBoundingClientRect().top,
      }));
      assert.ok(positions.guidance < positions.calendar);
      const pendingStyle = await to.evaluate(el => getComputedStyle(el).borderColor);
      await assertFits(single);
      await guidance.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `generated-artifacts/move-date-pending-${language}-${width}.jpg`, type: "jpeg", quality: 70 });
      await reopen();
      await assertText(from, /14.*2030/);
      await assertText(guidance, spanish ? /Ahora toca otro día/ : /another day/i);
      // Single day is a secondary, keyboard-operable action.
      await single.focus();
      await page.keyboard.press("Enter");
      await calendar.waitFor({ state: "hidden" });
      assert.equal(await page.locator('[data-testid^="date-row-"]').count(), 0);
      await trigger.click();
      await assertText(to, /14.*2030/);
      await assertText(confirm, spanish ? /^Confirmar el 14 de octubre$/ : /^Confirm October 14$/);
      assert.notEqual(await to.evaluate(el => getComputedStyle(el).borderColor), pendingStyle);
      // Clicking the selected single date clears the range.
      await click("2030-10-14");
      assert.equal(await confirm.count(), 0);
      assert.equal(await single.count(), 0);
      await assertText(from, spanish ? /inicio|inicial/i : /start/i);

      // Same-day second click, normal range, and fresh selection after completion.
      await click("2030-10-14");
      await click("2030-10-14");
      await assertText(confirm, spanish ? /^Confirmar el 14 de octubre$/ : /^Confirm October 14$/);
      await click("2030-10-16");
      await assertText(from, /16.*2030/);
      assert.equal(await confirm.count(), 0);
      await click("2030-10-19");
      await assertSelectedDays("2030-10-16", "2030-10-19", 4);
      await assertText(confirm, spanish ? /^Confirmar del 16 al 19 de octubre$/ : /^Confirm October 16.*19$/);
      await assertFits(confirm);
      await confirm.click();
      const rows = page.locator('[data-testid^="date-row-"]');
      assert.equal(await rows.count(), 4);
      const setStatus = async (index, status) => {
        await rows.nth(index).click();
        await page.locator('[data-radix-popper-content-wrapper] [data-state="open"]')
          .getByRole("button", { name: status, exact: true }).click();
      };
      const preferred = spanish ? "Preferido" : "Preferred";
      const available = spanish ? "Disponible" : "Available";
      const blocked = spanish ? "No disponible" : "Unavailable";
      for (let i = 0; i < 4; i++) assert.equal(await rows.nth(i).getAttribute("data-status"), "available");
      await setStatus(0, preferred);
      await setStatus(1, preferred);
      assert.equal(await rows.nth(0).getByLabel(spanish ? "Prioridad 1" : "Priority 1", { exact: true }).count(), 1);
      assert.equal(await rows.nth(1).getByLabel(spanish ? "Prioridad 2" : "Priority 2", { exact: true }).count(), 1);
      await trigger.click();
      await confirm.click();
      assert.equal(await rows.nth(0).getAttribute("data-status"), "preferred", "reconfirmation preserves preferences");
      await setStatus(0, blocked);
      assert.equal(await rows.nth(1).getByLabel(spanish ? "Prioridad 1" : "Priority 1", { exact: true }).count(), 1);
      await setStatus(1, available);
      await setStatus(1, blocked);
      await setStatus(2, blocked);
      await rows.nth(3).click();
      const blockedAction = page.locator('[data-radix-popper-content-wrapper] [data-state="open"]')
        .getByRole("button", { name: blocked, exact: true });
      assert.equal(await blockedAction.isDisabled(), true);
      await page.keyboard.press("Escape");
      await setStatus(0, available);
      await rows.nth(3).click();
      assert.equal(await blockedAction.isDisabled(), false);
      await page.keyboard.press("Escape");
      await assertFits(page.getByTestId("move-date-status-list"));

      await trigger.click();
      await click("2030-10-20");
      // Reject 15 and 16 inclusive days without silently resetting the start.
      await click("2030-11-03");
      await assertSelectedDays("2030-10-20", null, 1);
      await assertText(from, /20.*2030/);
      assert.equal(await confirm.count(), 0);
      await assertText(guidance, /14/);
      await click("2030-11-04");
      await assertText(from, /20.*2030/);
      assert.equal(await confirm.count(), 0);
      await click("2030-11-02");
      await assertSelectedDays("2030-10-20", "2030-11-02", 14);
      await assertText(confirm, spanish
        ? /^Confirmar del 20 de octubre al 2 de noviembre$/
        : /^Confirm October 20.*November 2$/);
      await confirm.click();
      assert.equal(await rows.count(), 14);
      for (let i = 0; i < 14; i++) assert.equal(await rows.nth(i).getAttribute("data-status"), "available");
      await trigger.click();
      await assertText(to, /2.*2030/);
      // Backward selection still sorts endpoints.
      await click("2030-10-25");
      await click("2030-10-22");
      await assertText(from, /22.*2030/);
      await assertText(to, /25.*2030/);
      // Calendar arrows retain keyboard operation and permit cross-year ranges.
      await calendar.locator("nav button").last().focus();
      await page.keyboard.press("Enter");
      await calendar.locator("nav button").last().click();
      await click("2030-12-28");
      await click("2031-01-04");
      await assertSelectedDays("2030-12-28", "2031-01-04", 8);
      await assertText(confirm, spanish
        ? /^Confirmar del 28 de diciembre de 2030 al 4 de enero de 2031$/
        : /^Confirm December 28, 2030.*January 4, 2031$/);
      await assertFits(confirm);
      await assertFits(calendar);
      await assertFits(from);
      await assertFits(to);
      await confirm.scrollIntoViewIfNeeded();
      assert.equal(await confirm.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight;
      }), true, "The full wrapped confirmation action must be reachable");
      await page.screenshot({ path: `generated-artifacts/move-date-${language}-${width}.jpg`, type: "jpeg", quality: 70 });
      await confirm.click();
      await trigger.click();
      await assertText(from, /28.*2030/);
      await assertText(to, /4.*2031/);
      // Arrow navigation and Space select a new start, not the old range start.
      await day("2030-12-28").focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("Space");
      await assertText(from, /29.*2030/);
      assert.equal(await confirm.count(), 0);
      await page.keyboard.press("Escape");
      await calendar.waitFor({ state: "hidden" });
      await page.waitForFunction(() => document.activeElement?.getAttribute("data-testid") === "button-move-availability-calendar");
      assert.equal(await trigger.evaluate(el => el === document.activeElement), true);
      assert.deepEqual(errors, []);
      console.log(`PASS ${language} ${width}px: summaries, guidance, single day, clearing, keyboard, ranges, limits, reopening, preferences, safeguard, layout`);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
