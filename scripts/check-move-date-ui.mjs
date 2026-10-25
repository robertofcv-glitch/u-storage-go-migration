import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { chromium } from "playwright";

// Anonymous UI only: never advance the wizard or submit a quote.
const baseURL = process.env.TEST_BASE_URL || `https://${process.env.REPLIT_DEV_DOMAIN}`;
const executablePath = existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined;
const browser = await chromium.launch({ executablePath, headless: true, args: ["--no-sandbox"] });
mkdirSync("generated-artifacts", { recursive: true });
try {
  for (const width of [1280, 768, 375, 320]) {
    for (const language of ["es", "en"]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      const errors = [];
      await page.route("**/api/scheduling/cities", route => route.fulfill({ json: [{ id: "synthetic-origin", name: "Synthetic origin", timezone: "America/Mexico_City" }] }));
      page.on("pageerror", error => errors.push(error.message));
      // Stable future dates, including past-date disabling and year boundaries.
      await page.clock.install({ time: new Date(2030, 9, 14, 12) });
      await page.goto(`${baseURL}/quote`);
      await page.addStyleTag({ content: "#replit-dev-banner { display: none !important; }" });
      if (language === "en") {
        await page.getByRole("button", { name: /^(Toggle Language\s*)?ES$/ }).filter({ visible: true }).click();
      }
      const spanish = language === "es";
      await page.getByRole("combobox", { name: spanish ? "Ciudad de origen para el calendario" : "Origin city for this calendar" }).selectOption("synthetic-origin");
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
        // Check painted highlights as well as DayPicker attributes and summary text.
        const startBackground = await day(start).evaluate(el => getComputedStyle(el).backgroundColor);
        assert.notEqual(startBackground, "rgba(0, 0, 0, 0)");
        assert.notEqual(startBackground, "rgb(255, 255, 255)");
        if (end) {
          assert.equal(await day(end).evaluate(el => getComputedStyle(el).backgroundColor), startBackground);
          const middle = calendar.locator('button[data-range-middle="true"]');
          if (await middle.count()) {
            const background = await middle.first().evaluate(el => getComputedStyle(el).backgroundColor);
            assert.notEqual(background, "rgba(0, 0, 0, 0)");
            assert.notEqual(background, startBackground);
          }
        }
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
        await calendar.waitFor({ state: "detached" });
        await rows.nth(index).click();
        await page.locator('[data-radix-popper-content-wrapper] [data-state="open"]')
          .getByRole("button", { name: status, exact: true }).click();
        // Let the closing animation finish before measurements and screenshots.
        await page.locator(".move-date-status-popover").waitFor({ state: "detached" });
      };
      const preferred = spanish ? "Preferido" : "Preferred";
      const available = spanish ? "Disponible" : "Available";
      const blocked = spanish ? "No disponible" : "Unavailable";
      const statusList = page.getByTestId("move-date-status-list");
      await assertText(statusList.locator("h3"), spanish ? /rango.*opcional/i : /window.*optional/i);
      await assertText(statusList.locator(".move-date-status-intro p"), spanish
        ? /Toca.*abrir.*Preferido, Disponible o No disponible/
        : /Tap.*open.*Preferred, Available, or Unavailable/);
      await assertText(statusList.locator(".move-date-priority-caption"), /1, 2/);
      const assertCompactGrid = async () => {
        await assertFits(statusList);
        await assertFits(statusList.locator(".move-date-status-grid"));
        const geometry = await statusList.evaluate(el => {
          const header = el.querySelector(".move-date-status-weekdays");
          const grid = el.querySelector(".move-date-status-grid");
          const box = grid.getBoundingClientRect();
          const labels = [...header.children].map(label => label.getBoundingClientRect());
          const buttons = [...el.querySelectorAll('[data-testid^="date-row-"]')];
          return {
            width: box.width,
            aligned: buttons.every(button => {
              const date = button.dataset.testid.slice("date-row-".length);
              const column = (new Date(`${date}T12:00:00`).getDay() + 6) % 7;
              const rect = button.getBoundingClientRect();
              const label = labels[column];
              return Math.abs((rect.left + rect.width / 2) - (label.left + label.width / 2)) < 1;
            }),
            targets: buttons.every(button => {
              const rect = button.getBoundingClientRect();
              // WCAG's 24px minimum is retained even in the nested 320px wizard.
              return rect.width >= 24 && rect.height >= 40 && rect.width <= 46 && rect.height <= 46;
            }),
            badgesFit: buttons.every(button => {
              const badge = button.querySelector(".move-date-priority-badge");
              if (!badge) return true;
              const number = button.querySelector(".move-date-status-day").getBoundingClientRect();
              const mark = badge.getBoundingClientRect();
              return mark.bottom <= number.top || mark.top >= number.bottom
                || mark.right <= number.left || mark.left >= number.right;
            }),
          };
        });
        assert.ok(geometry.width <= 320.5, "Grid should not stretch across the container");
        assert.equal(geometry.aligned, true, "Weekdays and dates must share column centers");
        assert.equal(geometry.targets, true, "Compact dates must retain usable touch targets");
        assert.equal(geometry.badgesFit, true, "Priority badges must not overlap date numbers");
      };
      for (let i = 0; i < 4; i++) assert.equal(await rows.nth(i).getAttribute("data-status"), "available");
      await assertCompactGrid();
      // Keyboard focus, active-popover marker, Escape focus restoration and outside dismissal.
      await rows.nth(0).focus();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Shift+Tab");
      assert.equal(await rows.nth(0).evaluate(el =>
        el.matches(":focus-visible") && getComputedStyle(el).outlineStyle !== "none"), true);
      await page.keyboard.press("Enter");
      const statusPopover = page.locator(".move-date-status-popover");
      await statusPopover.waitFor({ state: "visible" });
      assert.equal(await rows.nth(0).getAttribute("data-state"), "open");
      assert.notEqual(await rows.nth(0).evaluate(el => getComputedStyle(el).boxShadow), "none");
      await assertFits(statusPopover);
      await page.keyboard.press("Escape");
      await statusPopover.waitFor({ state: "hidden" });
      assert.equal(await rows.nth(0).evaluate(el => document.activeElement === el), true);
      await page.keyboard.press("Space");
      await statusPopover.waitFor({ state: "visible" });
      await statusList.locator("h3").click();
      await statusPopover.waitFor({ state: "hidden" });
      await setStatus(0, preferred);
      await setStatus(1, preferred);
      assert.equal(await rows.nth(0).getByLabel(spanish ? "Prioridad 1" : "Priority 1", { exact: true }).count(), 1);
      assert.equal(await rows.nth(1).getByLabel(spanish ? "Prioridad 2" : "Priority 2", { exact: true }).count(), 1);
      await trigger.click();
      await assertSelectedDays("2030-10-16", "2030-10-19", 4);
      await confirm.click();
      assert.equal(await rows.nth(0).getAttribute("data-status"), "preferred", "reconfirmation preserves preferences");
      await setStatus(0, blocked);
      assert.equal(await rows.nth(1).getByLabel(spanish ? "Prioridad 1" : "Priority 1", { exact: true }).count(), 1);
      for (const [index, marker] of [[0, "ban"], [1, "star"], [2, "check"]]) {
        assert.equal(await rows.nth(index).locator(`.move-date-status-mark svg.lucide-${marker}`).count(), 1,
          "Each status must have a non-color icon");
      }
      await assertCompactGrid();
      await statusList.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `generated-artifacts/move-date-preferences-${language}-${width}.jpg`, type: "jpeg", quality: 80 });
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
      // Two-digit ranks remain legible and do not collide with dates.
      for (let i = 0; i < 14; i++) await setStatus(i, preferred);
      assert.equal(await rows.nth(13).getByLabel(spanish ? "Prioridad 14" : "Priority 14", { exact: true }).count(), 1);
      await assertCompactGrid();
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
      await assertSelectedDays("2030-12-28", "2031-01-04", 8);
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
