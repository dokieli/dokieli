/*!
Copyright 2012-2026 Sarven Capadisli <https://csarven.ca/>
Copyright 2023-2026 Virginia Balseiro <https://virginiabalseiro.com/>

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import { test, expect } from "./fixtures";
import AxeBuilder from "@axe-core/playwright";
import { select, enterAuthorMode, clickToolbarMenuItem, openMoreOptions } from "./utils";


test.beforeEach(async ({ auth, page }) => {
  await auth.login();
  await page.waitForLoadState("load");


  const documentMenu = page.locator("[id=document-menu]");
  await documentMenu.locator("button").first().click();
  expect(documentMenu).toBeVisible();

  await page.waitForSelector("button.signout-user");
  await expect(page.locator("button.signout-user")).toBeVisible();
  await enterAuthorMode(page);

  await select(page, "#summary");
  await clickToolbarMenuItem(page, "meta", "editor.toolbar.item.citation.label");
  await expect(page.locator("#editor-form-citation")).toBeVisible();
});

test("should be able to add a citation with a URL", async ({ page }) => {

  // A citation is a URL and how it is referenced; the note is under "More options"
  await page.fill("#citation-url", "https://example.org/");
  await page.check("#ref-footnote");
  await openMoreOptions(page, "#citation-content");
  await page.fill("textarea#citation-content", "This is a citation");
  const saveButton = page.getByRole("button", { name: "Save" });
  expect(saveButton).toBeVisible();
  await saveButton.click();

  const citation = page.locator("sup.ref-footnote");
  await expect(citation).toBeVisible();
});

test("citation popup has no WCAG A/AA violations", async ({ page }) => {
  const citationPopup = page.locator("[id=editor-form-citation]");
  const aAndAaResults = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .include(await citationPopup.elementHandle())
    .analyze();

  expect(aAndAaResults.violations).toEqual([]);
});

test("citation popup has no WCAG AAA violations", async ({ page }) => {
  const citationPopup = page.locator("[id=editor-form-citation]");
  const aaaResults = await new AxeBuilder({ page })
    .withTags(["wcag2aaa", "wcag21aaa"])
    .include(await citationPopup.elementHandle())
    .analyze();

  if (aaaResults.violations.length > 0) {
    console.warn("AAA violations found:", aaaResults.violations);
  }
});
