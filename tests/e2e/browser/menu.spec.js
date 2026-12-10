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
import { select, enterAuthorMode } from "./utils";

// The menu is tabbed (Actions / Tools / Settings); buttons in an unselected tab
// are not clickable.
async function openMenuTab(page, name) {
  await page.locator("#document-menu > button").first().click();
  await expect(page.locator("[id=document-menu]")).toBeVisible();
  await page.locator(`#document-menu nav a:text-is("${name}")`).click();
}

test("menu should not have any automatically detectable accessibility issues", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("load");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();
  const results = await new AxeBuilder({ page })
    .include("#document-menu")
    .analyze();

  expect(results.violations).toEqual([]);
});

test("menu should not have any WCAG A or AA violations", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("load");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();
  const results = await new AxeBuilder({ page })
    .include("#document-menu")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();

  expect(results.violations).toEqual([]);
});

test("menu WCAG AAA violations", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("load");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  const results = await new AxeBuilder({ page })
    .include("#document-menu")
    .withTags(["wcag2aaa", "wcag21aaa"])
    .analyze();

  if (results.violations.length > 0) {
    console.warn("WCAG AAA issues:", results.violations);
  }
});


test("clicking on the menu button displays menu", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("load");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();
});

test("clicking on the sign in button displays sign in modal", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();
  const signinbtn = page.locator("[class=signin-user]");
  await signinbtn.click();
  const signinmodal = page.locator("[id=user-identity-input]");
  await expect(signinmodal).toBeVisible();
});

test("clicking on the reply button displays reply modal", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const replyBtn = page.locator("[class=resource-reply]");
  await replyBtn.click();
  const replyModal = page.locator("[id=reply-to-resource]");
  await expect(replyModal).toBeVisible();
});

test("clicking on the new button displays creates new document", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const newBtn = page.locator("[class=resource-new]");
  await newBtn.click();

  // New opens a template chooser; the document exists once one is created.
  await page.locator("#new-document-article").check();
  await page.locator("#new-document button.create").click();

  const newDoc = page.locator(".do-new");
  await expect(newDoc).toBeEditable();
});

test("clicking on the open button displays open document modal", async ({
  page,
  isMobile,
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
});

test("clicking on the save-as button displays save-as modal", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const saveAsBtw = page.locator("[class=resource-save-as]");
  await saveAsBtw.click();
  const saveAsModal = page.locator("[id=save-as-document]");
  await expect(saveAsModal).toBeVisible();
});


test("clicking on the memento button displays memento modal", async ({
  page,
  auth,
  isMobile,
}) => {
  await auth.login();
  await page.waitForLoadState("load");
  await select(page, "#summary");

  await page.goto("/tests/e2e/browser/html/memento.html");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const mementoBtw = page.locator("[class=resource-memento]");
  await mementoBtw.click();
  const mementoModal = page.locator("[id=memento-document]");
  await expect(mementoModal).toBeVisible();

  // const versionBtn = page.locator("[class=create-version]");
  // await expect(versionBtn).toBeVisible();
  // const immutableBtn = page.locator("[class=create-immutable]");
  // await expect(immutableBtn).toBeVisible();
  // const snapshotBtn = page.locator("[class=snapshot-internet-archive]");
  // await expect(snapshotBtn).toBeVisible();
  // const exportBtn = page.locator("[class=export-as-html]");
  // await expect(exportBtn).toBeVisible();
});


test("clicking on the robustify links button displays robustify links modal", async ({
  page,
  auth,
  isMobile,
}) => {
  await auth.login();
  await page.waitForLoadState("load");
  await select(page, "#summary");

  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  // Robustify links works in edit mode, from the menu's Advanced group
  await enterAuthorMode(page);
  if (!(await menu.isVisible())) {
    await page.locator("#document-menu > button").click();
  }
  const advanced = page.locator("#menu-group-advanced");
  if (!(await advanced.evaluate((details) => details.open))) {
    await advanced.locator("> summary").click();
  }
  const robustifyLinksBtw = page.locator("[class=robustify-links]");
  await robustifyLinksBtw.click();
  const robustifyLinksModal = page.locator("[id=robustify-links]");
  await expect(robustifyLinksModal).toBeVisible();
});

test("clicking on the edit button button enables author mode", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const editBtw = page.locator("[class=editor-enable]");
  await editBtw.click();
  const documentEditor = page.locator("[class=ProseMirror]");
  await expect(documentEditor).toHaveAttribute("contenteditable", "true");
});

test("clicking on the source button displays source modal", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await openMenuTab(page, "Tools");

  const sourceBtn = page.locator("[class=resource-source]");
  await sourceBtn.click();
  const sourceModal = page.locator("[id=source-view]");
  await expect(sourceModal).toBeVisible();
});

test("clicking on the embed button embed data modal", async ({
  page,
  isMobile,
}) => {
  await page.goto("/");
  await expect(page.locator("[id=document-menu]")).not.toBeVisible();

  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();

  const editButton = page.locator(".editor-enable");
  await editButton.click();

  // Enabling the editor closes the menu; embed lives under the Tools tab.
  await openMenuTab(page, "Tools");

  const embedBtn = page.locator("[class=embed-data-meta]");
  await embedBtn.click();
  const embedModal = page.locator("[id=embed-data-entry]");
  await expect(embedModal).toBeVisible();
});
