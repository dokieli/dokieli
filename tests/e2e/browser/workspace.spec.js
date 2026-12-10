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

// The test storage has no search service, so the workspace reads the storage's folders for its
// cards and searches dokieli's index documents, which hold titles and addresses but no text.
// The documents keep their names and titles between runs, so the index keeps one entry for each.

test.describe.configure({ mode: "serial" });

const at = (name) => new URL(name, process.env.TEST_RESOURCE_URL).href;
const documentURL = at("workspace-e2e.html");
const untitledURL = at("workspace-e2e-untitled.html");
const title = "Otters workspacee2etitle";
let token;

const documentHTML = ({ title, body, types = "schema:CreativeWork" }) => `<!DOCTYPE html>
<html lang="en" xml:lang="en" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <title>${title || "Untitled"}</title>
  </head>
  <body about="" prefix="rdf: http://www.w3.org/1999/02/22-rdf-syntax-ns# schema: http://schema.org/ bibo: http://purl.org/ontology/bibo/" typeof="${types}">
    <main>
      <article about="" datatype="rdf:HTML" property="schema:description">
        <h1 property="schema:name">${title}</h1>
        <section id="notes" inlist="" rel="schema:hasPart" resource="#notes">
          <h2 property="schema:name">Notes</h2>
          <div datatype="rdf:HTML" property="schema:description">
            <p>${body}</p>
          </div>
        </section>
      </article>
    </main>
  </body>
</html>
`;

async function put(page, url, contentType, body) {
  const status = await page.evaluate(async ({ url, contentType, body }) => {
    const response = await window.DO.C.Session.authFetch(url, { method: "PUT", headers: { "content-type": contentType }, body });
    return response.status;
  }, { url, contentType, body });
  expect(status).toBeLessThan(300);
}

// The index is read again on a fresh page, so the search is repeated from one until it shows
async function search(page, params, check) {
  await page.goto(`/workspace/#${new URLSearchParams(params)}`);
  await expect(async () => {
    await page.reload();
    await check();
  }).toPass({ timeout: 90000, intervals: [3000] });
}

test.beforeEach(async ({ auth, page }) => {
  await auth.login();
  await page.waitForLoadState("load");

  token = `${Date.now()}`;
  await put(page, documentURL, "text/html", documentHTML({ title, body: `They hold hands, body${token}.`, types: "schema:CreativeWork bibo:Slideshow" }));
  await put(page, untitledURL, "text/html", documentHTML({ title: "", body: "Nothing above." }));
});

test("documents show their title, and Untitled without one, read from the storage's folders", async ({ page }) => {
  await page.goto("/workspace/#documents");
  const cards = page.locator("#documents-list li");
  const card = cards.filter({ has: page.locator(`a[href="${documentURL}"]`) });
  const untitled = cards.filter({ has: page.locator(`a[href="${untitledURL}"]`) });

  await expect(card.locator("a")).toHaveText(title, { timeout: 90000 });
  await expect(untitled.locator("a")).toHaveText("Untitled", { timeout: 30000 });
  await expect(card.locator('[data-i18n="workspace.continue-writing.saved"]')).toHaveText("Saved");
  await expect(card.locator('[data-i18n="workspace.continue-writing.unsaved"]')).toHaveCount(0);

  // Previews and templates come from a search service
  await expect(card.locator("p")).toHaveCount(0);
  await expect(card.locator('[data-i18n^="resource-type."]')).toHaveCount(0);
});

test("search matches titles and addresses only, and says so, without a search service", async ({ page }) => {
  // Listing the documents adds the ones the index does not have yet, once every folder is read
  const index = (method) => page.waitForResponse((response) => /\/documents\.ttl$/.test(response.url()) && response.request().method() === method, { timeout: 120000 });
  const read = index("GET");
  const written = index("PATCH").catch(() => {});
  await page.goto("/workspace/#documents");
  await expect(page.locator(`#documents-list a[href="${documentURL}"]`)).toHaveText(title, { timeout: 90000 });
  if (!(await (await read).text()).includes("workspace-e2e.html")) await written;

  const results = page.locator("#search-results ul > li");
  const result = results.filter({ has: page.locator(`a[href="${documentURL}"]`) });

  await search(page, { search: "workspacee2etitle" }, async () => {
    await expect(result.locator(`a[href="${documentURL}"]`)).toHaveText(title, { timeout: 10000 });
  });
  await expect(page.locator("#search-note")).toBeVisible();
  await expect(page.locator("#search-note")).toContainText("titles and addresses");

  await search(page, { search: "workspace-e2e.html" }, async () => {
    await expect(result).toHaveCount(1, { timeout: 10000 });
  });

  await search(page, { search: `body${token}` }, async () => {
    await expect(page.locator('#search-results [data-i18n="search.no-results"]')).toBeVisible({ timeout: 10000 });
  });
  await expect(results).toHaveCount(0);
});
