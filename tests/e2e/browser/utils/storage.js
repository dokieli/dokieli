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


// The storage root of the test account, from its WebID
export function storageRoot() {
  return new URL("/", process.env.WEBID).href;
}

// The folder a store of each visibility goes in; separate, so making one public does not expose the other
export function annotationStoreURL(visibility) {
  return `${storageRoot()}${visibility === "public" ? "annotations-public/" : "annotations/"}`;
}

// Adds an annotation store in the account's storage when dokieli asks for one before posting,
// as someone does on their first annotation
export async function addAnnotationStoreIfAsked(page, action) {
  const form = page.locator(`#editor-form-${action}`);
  const visibility = (await form.locator(".editor-form-access").isChecked()) ? "public" : "private";
  // A store the account already has for this visibility is offered as a checkbox
  if (await form.locator(`.annotation-location-selection input[data-visibility="${visibility}"]`).count()) return false;
  const setup = form.locator('.annotation-location-setup button[data-location="annotation-store"]');
  if (!(await setup.count())) return false;
  // The button is under More options
  const more = form.locator(".editor-form-advanced-toggle");
  if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
  await setup.click();
  const dialog = page.locator("#annotation-store-dialog");
  await expect(dialog).toBeVisible();
  // The field is filled with the storage root first; type over it once it is
  const location = dialog.locator("#annotation-store-dialog-location-input");
  await expect(location).not.toHaveValue("");
  const store = annotationStoreURL(visibility);
  await fillLocation(location, store);
  await expect(location).toHaveValue(store);
  await dialog.locator("button.submit").click();
  await expect(dialog).toHaveCount(0, { timeout: 30000 });
  // The form is redrawn with the new store, chosen; anything typed before then is lost
  await expect(form.locator(`.annotation-location-selection input[data-visibility][value="${store}"]`)).toBeChecked({ timeout: 30000 });
  return true;
}

// Sets an annotation form to public or private, and not encrypted, from its menus
export async function setAnnotationVisibility(page, action, visibility) {
  const form = page.locator(`#editor-form-${action}`);
  const pick = async (kind, value) => {
    if (await form.locator(`[id="${action}-${kind}-menu-${value}"]`).isChecked()) return;
    await form.locator(`.resource-visibility-menu[data-menu="${kind}"] > summary`).click();
    await form.locator(`label[for="${action}-${kind}-menu-${value}"]`).click();
  };
  await pick("encrypt", "unencrypted");
  await pick("access", visibility);
  await expect(form.locator(".editor-form-encrypt")).not.toBeChecked();
  await expect(form.locator(".editor-form-access")).toBeChecked({ checked: visibility === "public" });
}

// The account's type index of a visibility, from its profile (public) or preferences file (private)
async function typeIndexURL(page, visibility) {
  return page.evaluate(async ({ webId, visibility }) => {
    const f = window.DO.C.Session.authFetch;
    const read = async (url) => (await f(url, { headers: { accept: "application/n-triples" }, cache: "no-store" })).text();
    const profile = await read(new URL(webId).href.split("#")[0]);
    if (visibility === "public") return profile.match(/solid\/terms#publicTypeIndex> <([^>]+)>/)?.[1] || null;
    const prefs = profile.match(/space#preferencesFile> <([^>]+)>/)?.[1];
    return prefs ? (await read(prefs)).match(/solid\/terms#privateTypeIndex> <([^>]+)>/)?.[1] || null : null;
  }, { webId: process.env.WEBID, visibility });
}

// Where the account's annotation store of a visibility is, as registered in its type index
export async function annotationStoreOf(page, visibility) {
  const index = await typeIndexURL(page, visibility);
  if (!index) return null;
  return page.evaluate(async (index) => {
    const text = await (await window.DO.C.Session.authFetch(index, { headers: { accept: "application/n-triples" }, cache: "no-store" })).text();
    const lines = text.split("\n");
    const annotationTypes = new Set(lines.filter((l) => l.includes("solid/terms#forClass> <http://www.w3.org/ns/oa#Annotation>")).map((l) => l.split(" ")[0]));
    const container = lines.find((l) => annotationTypes.has(l.split(" ")[0]) && l.includes("solid/terms#instanceContainer>"));
    return container ? container.split(" ")[2].slice(1, -1) : null;
  }, index);
}

// Forgets the account's annotation store of a visibility, so dokieli asks for one again as on
// first use, on a device it has not been used on. Only the type index registration goes; the
// folder and what is in it stay.
export async function forgetAnnotationStore(page, visibility) {
  const index = await typeIndexURL(page, visibility);
  if (index) {
    const status = await page.evaluate(async (index) => {
      const f = window.DO.C.Session.authFetch;
      const lines = (await (await f(index, { headers: { accept: "application/n-triples" }, cache: "no-store" })).text()).split("\n").filter(Boolean);
      const stores = new Set(lines
        .filter((l) => l.includes("solid/terms#instanceContainer>"))
        .map((l) => l.split(" ")[0])
        .filter((subject) => lines.some((l) => l.startsWith(`${subject} `) && l.includes("forClass> <http://www.w3.org/ns/oa#Annotation>"))));
      if (!stores.size) return 200;
      const deletes = lines.filter((l) => stores.has(l.split(" ")[0])).join("\n");
      const response = await f(index, {
        method: "PATCH",
        headers: { "content-type": "text/n3" },
        body: `@prefix solid: <http://www.w3.org/ns/solid/terms#>.\n_:forget a solid:InsertDeletePatch;\n  solid:deletes { ${deletes} }.\n`,
      });
      return response.status;
    }, index);
    expect(status).toBeLessThan(300);
  }
  // dokieli keeps the type indexes it had on this device, so first use is tried from a new one
  // (a fresh browser context) after this
}

// Registers the account's annotation store of a visibility again if it has none, as dokieli
// would when one is added, so a test that forgot it leaves the account as the others need it
export async function restoreAnnotationStore(page, visibility) {
  if (await annotationStoreOf(page, visibility)) return;
  const index = await typeIndexURL(page, visibility);
  expect(index, `The account has no ${visibility} type index to register the annotation store in`).toBeTruthy();
  const status = await page.evaluate(async ({ index, store }) => {
    const response = await window.DO.C.Session.authFetch(index, {
      method: "PATCH",
      headers: { "content-type": "text/n3" },
      body: `@prefix solid: <http://www.w3.org/ns/solid/terms#>.\n_:restore a solid:InsertDeletePatch;\n  solid:inserts { <#annotation-store-${Date.now()}> a solid:TypeRegistration; solid:forClass <http://www.w3.org/ns/oa#Annotation>; solid:instanceContainer <${store}>. }.\n`,
    });
    return response.status;
  }, { index, store: annotationStoreURL(visibility) });
  expect(status).toBeLessThan(300);
}

// The account's annotation indexes (listing its annotations by target), from both type indexes
async function annotationIndexURLs(page) {
  const urls = [];
  for (const visibility of ["private", "public"]) {
    const index = await typeIndexURL(page, visibility);
    if (!index) continue;
    urls.push(...await page.evaluate(async (index) => {
      const lines = (await (await window.DO.C.Session.authFetch(index, { headers: { accept: "application/n-triples" }, cache: "no-store" })).text()).split("\n");
      const annotationTypes = new Set(lines.filter((l) => l.includes("solid/terms#forClass> <http://www.w3.org/ns/oa#Annotation>")).map((l) => l.split(" ")[0]));
      return lines.filter((l) => annotationTypes.has(l.split(" ")[0]) && l.includes("solid/terms#instance>")).map((l) => l.split(" ")[2].slice(1, -1));
    }, index));
  }
  return [...new Set(urls)];
}

// Takes annotations out of the account's annotation indexes, as dokieli's delete does
export async function removeFromAnnotationIndexes(page, annotations) {
  for (const index of await annotationIndexURLs(page)) {
    const status = await page.evaluate(async ({ index, annotations }) => {
      const f = window.DO.C.Session.authFetch;
      const lines = (await (await f(index, { headers: { accept: "application/n-triples" }, cache: "no-store" })).text()).split("\n").filter(Boolean);
      const deletes = lines.filter((l) => annotations.includes(l.split(" ")[0].slice(1, -1)));
      if (!deletes.length) return 200;
      const response = await f(index, {
        method: "PATCH",
        headers: { "content-type": "text/n3" },
        body: `@prefix solid: <http://www.w3.org/ns/solid/terms#>.\n_:remove a solid:InsertDeletePatch;\n  solid:deletes { ${deletes.join("\n")} }.\n`,
      });
      return response.status;
    }, { index, annotations });
    expect(status).toBeLessThan(300);
  }
}

// dokieli adds a new annotation to the account's index in the background after posting; waits for that
export async function waitUntilIndexed(page, url) {
  const indexes = await annotationIndexURLs(page);
  await expect.poll(async () => page.evaluate(async ({ indexes, url }) => {
    for (const index of indexes) {
      const text = await (await window.DO.C.Session.authFetch(index, { headers: { accept: "application/n-triples" }, cache: "no-store" })).text();
      if (text.includes(`<${url}> `)) return true;
    }
    return false;
  }, { indexes, url }), { timeout: 30000 }).toBe(true);
}

// Deletes an annotation the test posted, and its index entries, so the account does not fill up
export async function removeAnnotation(page, url) {
  await page.evaluate((url) => window.DO.C.Storage.delete(url).catch(() => {}), url);
  await removeFromAnnotationIndexes(page, [url]);
}

// Posts an annotation of a visibility on the selected text, adding the store if dokieli asks;
// returns the annotation's address
export async function postAnnotation(page, { action = "comment", text, visibility }) {
  await page.locator(`[id="editor-button-${action}"]`).click();
  await expect(page.locator(`textarea#${action}-content`)).toBeVisible();
  await setAnnotationVisibility(page, action, visibility);
  // Before the note: adding a store redraws the form
  await addAnnotationStoreIfAsked(page, action);
  await setAnnotationVisibility(page, action, visibility);
  await page.fill(`textarea#${action}-content`, text);
  await page.getByRole("button", { name: "Post" }).click();
  const annotation = page.locator("sup.ref-annotation").last();
  await expect(annotation).toBeVisible({ timeout: 30000 });
  const saved = await annotation.locator("a").first().getAttribute("resource");
  expect(saved).toBeTruthy();
  return saved;
}

export async function openFromMenu(page, url) {
  // The menu may still be open, and its button would close it
  const open = page.locator("#document-menu .resource-open");
  if (!(await open.isVisible())) await page.locator("#document-menu > button").click();
  await open.click();
  const modal = page.locator("[id=open-document]");
  const input = modal.locator('input[id="location-open-document-input"]');
  await expect(input).toBeVisible();
  await fillLocation(input, url);
  await modal.locator('button:has-text("Open")').click();
}

// Lenient for now: signed in, dokieli fills a dialog's location field with the storage root shortly
// after the dialog opens, replacing what was typed (to revisit). Fills until the value stays.
// The fill comes back after the dialog's folder listing has loaded, so that is waited for first.
export async function fillLocation(input, value) {
  const id = await input.getAttribute("id");
  if (id?.endsWith("-input")) {
    const listing = input.page().locator(`[id="${id.replace(/-input$/, "-listing")}"] > *`).first();
    await listing.waitFor({ state: "attached", timeout: 20000 }).catch(() => {});
  }
  await expect(async () => {
    await input.fill(value);
    await input.page().waitForTimeout(1500);
    await expect(input).toHaveValue(value, { timeout: 100 });
  }).toPass({ timeout: 30000 });
}

// Opens the menu unless it is already open, since its button toggles it
export async function ensureMenuOpen(page) {
  if (!(await page.locator("#document-menu-tabs").isVisible())) {
    await page.locator("#document-menu > button").click();
  }
  await expect(page.locator("#document-menu-tabs")).toBeVisible();
}
