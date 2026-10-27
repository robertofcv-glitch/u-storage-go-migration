import type { Locator } from "playwright";
import { mkdir } from "node:fs/promises";

/** Exercise the visible styled control, never its private form bridge. */
export async function selectPlatformOption(trigger: Locator, value: string) {
  await trigger.click();
  const page = trigger.page();
  const option = page.getByRole("option").and(page.locator(`[data-platform-value=${JSON.stringify(value)}]`));
  await option.click();
  await page.locator('[role="listbox"]').waitFor({ state: "detached" });
}

export async function platformOptions(trigger: Locator) {
  await trigger.click();
  const options = await trigger.page().getByRole("option").evaluateAll(items =>
    items.map(item => ({ value: item.getAttribute("data-platform-value"), label: item.textContent?.trim() || "" })));
  await trigger.page().keyboard.press("Escape");
  await trigger.page().locator('[role="listbox"]').waitFor({ state: "detached" });
  return options;
}

export async function capturePlatformOptions(trigger: Locator, name: string) {
  await trigger.click();
  await trigger.page().getByRole("listbox").waitFor();
  await trigger.page().addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" });
  await mkdir("generated-artifacts/dropdowns", { recursive: true });
  await trigger.page().screenshot({ path: `generated-artifacts/dropdowns/${name}.png` });
  await trigger.page().keyboard.press("Escape");
  await trigger.page().locator('[role="listbox"]').waitFor({ state: "detached" });
}
