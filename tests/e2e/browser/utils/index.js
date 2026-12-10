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

import { expect } from "../fixtures";

// FIXME: I think the following function is not used anywhere
export async function selectText(wordToSelect, page) {
  const boundingBox = await page.evaluate((wordToSelect) => {
    const range = document.createRange();
    const selection = window.getSelection();

    const textNodes = document.evaluate(
      "//text()[contains(., '" + wordToSelect + "')]",
      document,
      null,
      XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,
      null
    );

    for (let i = 0; i < textNodes.snapshotLength; i++) {
      const textNode = textNodes.snapshotItem(i);
      const nodeText = textNode.textContent;
      const startOffset = nodeText.indexOf(wordToSelect);
      const endOffset = startOffset + wordToSelect.length;

      range.setStart(textNode, startOffset);
      range.setEnd(textNode, endOffset);

      selection.removeAllRanges();
      selection.addRange(range);

      const rect = range.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        };
      }
    }
    return null;
  }, wordToSelect);

  if (boundingBox) {
    const startX = boundingBox.x;
    const startY = boundingBox.y;
    const endX = startX + boundingBox.width;
    const endY = startY + boundingBox.height;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(endX, endY);
    await page.mouse.up();
  } else {
    console.log("Word not found on the page.");
  }
}

export async function select(page, selector) {
  // Click and drag on text to select it
  const text = page.locator(selector);

  // Lenient for now: just after switching to edit mode, dokieli collapses a mouse selection
  // (to revisit), so the drag is repeated until a selection stays.
  for (let attempt = 0; attempt < 10; attempt++) {
    const box = await text.boundingBox();
    const y = box.y + Math.min(10, box.height / 2);

    // Drag forwards with intermediate moves: a single jump never extends a
    // selection, so the toolbar would never be triggered.
    await page.mouse.move(box.x + 5, y);
    await page.mouse.down();
    await page.mouse.move(box.x + Math.min(400, box.width - 10), y, { steps: 10 });
    await page.mouse.up();

    await page.waitForTimeout(300);
    if (await page.evaluate(() => String(window.getSelection()).trim().length > 0)) break;
    await page.waitForTimeout(500);
  }

  // Wait for the toolbar to be visible
  const toolbar = page.locator(".editor-toolbar");
  await expect(toolbar).toBeVisible();
}

// Touch selection never fires mouseup, so this goes through selectionchange and touchend
export async function selectByTouch(page, selector) {
  await page.locator(".editor-toolbar").waitFor({ state: "attached" });

  await page.evaluate((selector) => {
    const node = document.querySelector(selector);
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const textNode = walker.nextNode();
    const range = document.createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, Math.min(20, textNode.length));
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.dispatchEvent(new TouchEvent("touchend", { bubbles: true }));
  }, selector);

  const toolbar = page.locator(".editor-toolbar");
  await expect(toolbar).toBeVisible();
}

export async function toggleMode(page, mode) {
  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();
  // Toggle mode
  if (mode === "author") {
    // The editor reseeds its content once after opening, which would drop an earlier selection
    await page.evaluate(() => {
      window.__editorReady = new Promise((resolve) => window.addEventListener("dokieli:editor-ready", resolve, { once: true }));
    });
    const editButton = page.locator(".editor-enable");
    await editButton.click();
    // Wait for document to be editable
    const documentEditor = page.locator(".ProseMirror");
    await expect(documentEditor).toHaveAttribute("contenteditable", "true");
    await page.evaluate(() => window.__editorReady);
  } else {
    const editButton = page.locator(".editor-disable");
    await editButton.click();
    // Wait for document to be read-only
    const documentEditor = page.locator(".ProseMirror");
    await expect(documentEditor).toHaveAttribute("contenteditable", "false");
  }
}

export async function openMenu (page) {
  await page.locator("#document-menu > button").click();
  const menu = page.locator("[id=document-menu]");
  await expect(menu).toBeVisible();
};
// The menu groups its buttons in tabs (actions, tools, settings); only the selected one is shown
export async function openMenuTab(page, tab) {
  await page.locator(`#document-menu-tabs a[href="#menu-${tab}"]`).click();
  await expect(page.locator(`#menu-${tab}`)).toBeVisible();
}

// Annotation forms keep tags, language, license and storage locations under "More options"
export async function openMoreOptions(page, field) {
  await page.locator(`form:has(${field}) .editor-form-advanced-toggle`).click();
  await expect(page.locator(field)).toBeVisible();
}

// Some author toolbar actions live in its dropdown menus (e.g. align, plus); opens one and clicks an item
export async function clickToolbarMenuItem(page, menu, labelKey) {
  await page.locator(`#editor-dropdown-trigger-${menu}`).click();
  await page.locator(`#editor-dropdown-panel-${menu} .editor-dropdown-item:has([data-i18n="${labelKey}"])`).click();
}

// Enables the editor from the open menu and waits until it is ready; it reseeds its content
// once after opening, which would drop a selection made before that
export async function enterAuthorMode(page) {
  await page.evaluate(() => {
    window.__editorReady = new Promise((resolve) => window.addEventListener("dokieli:editor-ready", resolve, { once: true }));
  });
  await page.locator(".editor-enable").click();
  await expect(page.locator(".ProseMirror")).toHaveAttribute("contenteditable", "true");
  await page.evaluate(() => window.__editorReady);
}

// Deletes the annotation behind a marker: the marker toggles the notifications panel holding it,
// which may already be open. With text, deletes the note holding that text
export async function deleteAnnotation(page, marker, text) {
  const panel = page.locator("#document-activities");
  await marker.click();
  await page.waitForTimeout(1000);
  if (!(await panel.isVisible())) {
    await marker.click();
  }
  await expect(panel).toBeVisible();
  const note = text ? panel.locator("article", { hasText: text }) : panel;
  await note.locator("button.delete").first().click();
  // Deleting also updates the annotation index in the background; let it finish before the test ends
  await page.waitForLoadState("networkidle");
  if (!text) {
    await expect(page.locator("sup.ref-annotation")).not.toBeVisible();
  }
}

// Changes the signed-in account's profile with an N3 Patch; triples are N-Triples-like statements
export async function patchProfile(page, { inserts = "", deletes = "" }) {
  const status = await page.evaluate(async ({ webId, inserts, deletes }) => {
    const profile = new URL(webId);
    profile.hash = "";
    const response = await window.DO.C.Session.authFetch(profile.href, {
      method: "PATCH",
      headers: { "content-type": "text/n3" },
      body: `@prefix solid: <http://www.w3.org/ns/solid/terms#>.
_:patch a solid:InsertDeletePatch${inserts ? `;\n  solid:inserts { ${inserts} }` : ""}${deletes ? `;\n  solid:deletes { ${deletes} }` : ""}.
`,
    });
    return response.status;
  }, { webId: process.env.WEBID, inserts, deletes });
  expect(status).toBeLessThan(300);
}
