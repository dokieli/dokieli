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
import { fillLocation } from "./utils/storage.js";


let copyURL;

test.beforeEach(async ({ auth, page }) => {
  await auth.login();
  await page.waitForLoadState("load");

  // Its own copy of the test document, so saving leaves the shared one as it is
  copyURL = new URL(`save-${Date.now()}.html`, process.env.TEST_RESOURCE_URL).href;
  await page.evaluate(async ({ from, to }) => {
    const html = await (await window.DO.C.Session.authFetch(from, { headers: { accept: "text/html" } })).text();
    const response = await window.DO.C.Session.authFetch(to, { method: "PUT", headers: { "content-type": "text/html" }, body: html });
    if (!response.ok) throw new Error(`Copying the test document: ${response.status}`);
  }, { from: process.env.TEST_RESOURCE_URL, to: copyURL });
});

test.afterEach(async ({ page }) => {
  await page.evaluate((url) => window.DO.C.Session.authFetch(url, { method: "DELETE" }).catch(() => {}), copyURL);
});
test("saves changes to existing documents", async ({ page }) => {
  await page.waitForLoadState("load");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = await page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();
  

  const openBtn = page.locator("[class=resource-open]");
  await openBtn.click();
  const openModal = page.locator("[id=open-document]");
  await expect(openModal).toBeVisible();

  const urlInput = await openModal.locator(
    'input[id="location-open-document-input"]'
  );
  await fillLocation(urlInput, copyURL);

  const openButton = await openModal.locator('button:has-text("Open")');
  await openButton.click();

  const documentContent = page.locator('text="This is a test"');
  // Opening fetches the document from the storage server, which can take a while
  await expect(documentContent).toBeVisible({ timeout: 15000 });

  // Toggle author mode
  await page.locator("#document-menu > button").click();
  await expect(menu).toBeVisible();
  const editButton = await page.locator(".editor-enable");
  await editButton.click();
  await page.waitForTimeout(2000);

  // input new text
  const documentInput = await page.locator("h1");
  await documentInput.fill("This is a test - edited");
  await documentInput.press("Enter");

  // save changes
  await page.locator("#document-menu > button").click();
  await page.waitForSelector("#document-menu", { state: "visible" });
  await expect(menu).toBeVisible();
  const saveBtn = page.locator("[class=resource-save]");
  await saveBtn.click();
  const saveSuccess = page.locator("text=Saved document to");
  await expect(saveSuccess).toBeVisible();

  // What was written: the article describes the document, without the editor's wrapper
  const saved = await page.evaluate(async (url) => (await window.DO.C.Session.authFetch(url, { headers: { accept: "text/html" } })).text(), copyURL);
  expect(saved).toContain("This is a test - edited");
  expect(saved).toMatch(/<article[^>]*\sdatatype="rdf:HTML"[^>]*\sproperty="schema:description"/);
  expect(saved).not.toContain("ProseMirror");
});
