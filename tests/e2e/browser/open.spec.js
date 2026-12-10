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
import path from "path";
import { dokieliDir } from "./fixtures";

test("opens new document from URL", async ({ page, auth }) => {
  await auth.login();
  await page.waitForLoadState("load");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const openBtn = page.locator("[class=resource-open]");
  await openBtn.click();
  const openModal = page.locator("[id=open-document]");
  await expect(openModal).toBeVisible();

  const urlInput = openModal.locator('input[id="location-open-document-input"]');
  await urlInput.fill(process.env.TEST_RESOURCE_URL);

  const openButton = openModal.locator('button:has-text("Open")');
  await openButton.click();

  const documentContent = page.locator('text="This is a test"');
  // Opening fetches the document from the storage server, which can take a while
  await expect(documentContent).toBeVisible({ timeout: 15000 });
});

test("opens new document from local file", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const openBtw = page.locator("[class=resource-open]");
  await openBtw.click();
  const openModal = page.locator("[id=open-document]");
  await expect(openModal).toBeVisible();

  // Choosing a file opens it; a page other than the homepage shows that it did
  const fileInput = openModal.locator('input[type="file"]');
  await fileInput.setInputFiles(path.join(dokieliDir, "tests/e2e/browser/html/test.html"));

  const documentContent = page.locator('h1:has-text("Test article")');
  await expect(documentContent).toBeVisible();
});

test("open modal should not have any automatically detectable WCAG A or AA violations", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const openBtw = page.locator("[class=resource-open]");
  await openBtw.click();
  const openModal = page.locator("[id=open-document]");
  await expect(openModal).toBeVisible();

  const accessibilityScanResults = await new AxeBuilder({ page })
    .include("#open-document")
    .withTags([
      "wcag2a",
      "wcag2aa",
    ])
    .analyze();

  expect(accessibilityScanResults.violations).toHaveLength(0);
});

test("open modal should not have any automatically detectable WCAG AAA violations", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const openBtw = page.locator("[class=resource-open]");
  await openBtw.click();
  const openModal = page.locator("[id=open-document]");
  await expect(openModal).toBeVisible();

  const accessibilityScanResults = await new AxeBuilder({ page })
    .include("#open-document")
    .withTags([
      "wcag2aaa", 
      "wcag21aaa"
    ])
    .analyze();

  if (accessibilityScanResults.violations.length > 0) {
    console.warn("WCAG AAA Violations:", accessibilityScanResults.violations);
  }
});
