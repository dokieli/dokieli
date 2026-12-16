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

import base, { chromium } from "@playwright/test";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// The dokieli checkout under test: served, read for its built script, and loaded as the extension
export const dokieliDir = path.resolve(__dirname, "../../../..");
const extensionPath = dokieliDir;

const keptResources = /(^|\/)(index\.ttl|settings\/.*|profile\/.*|annotations(-public)?\/|inbox\/)$|\.(acl|meta)$/;

function trackCreated(context) {
  const created = new Set();
  if (!process.env.WEBID) return created;
  const root = new URL("/", process.env.WEBID).href;
  context.on("response", (response) => {
    if (response.status() !== 201) return;
    const request = response.request();
    const method = request.method();
    const location = method === "POST" ? response.headers().location : method === "PUT" ? request.url() : null;
    if (!location) return;
    const url = new URL(location, request.url()).href;
    if (url.startsWith(root) && !keptResources.test(url.slice(root.length))) created.add(url);
  });
  return created;
}

async function deleteCreated({ urls, webId }) {
  if (typeof DO === "undefined" || !DO.C?.Session?.isActive) return null;
  const authFetch = DO.C.Session.authFetch;
  const failed = [];
  for (const url of urls) {
    let status = 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      try { status = (await authFetch(url, { method: "DELETE" })).status; }
      catch { status = 0; }
      if (status && status !== 429) break;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    if (!status || (status >= 300 && status !== 404)) failed.push(`${status} ${url}`);
  }

  const read = async (url) => (await (await authFetch(url, { headers: { accept: "application/n-triples" }, cache: "no-store" })).text()).split("\n").filter(Boolean);
  const objectOf = (lines, predicate) => lines.find((line) => line.includes(predicate))?.split(" ")[2].slice(1, -1);
  const profile = await read(webId.split("#")[0]);
  const preferences = objectOf(profile, "space#preferencesFile>");
  const typeIndexes = [
    objectOf(profile, "solid/terms#publicTypeIndex>"),
    preferences && objectOf(await read(preferences), "solid/terms#privateTypeIndex>"),
  ].filter(Boolean);
  const indexes = new Set();
  for (const typeIndex of typeIndexes) {
    const lines = await read(typeIndex);
    const registrations = new Set(lines.filter((line) => line.includes("solid/terms#forClass> <http://www.w3.org/ns/oa#Annotation>")).map((line) => line.split(" ")[0]));
    lines.filter((line) => registrations.has(line.split(" ")[0]) && line.includes("solid/terms#instance>")).forEach((line) => indexes.add(line.split(" ")[2].slice(1, -1)));
  }
  for (const index of indexes) {
    const deletes = (await read(index)).filter((line) => urls.includes(line.split(" ")[0].slice(1, -1)));
    if (!deletes.length) continue;
    const response = await authFetch(index, {
      method: "PATCH",
      headers: { "content-type": "text/n3" },
      body: `@prefix solid: <http://www.w3.org/ns/solid/terms#>.\n_:remove a solid:InsertDeletePatch;\n  solid:deletes { ${deletes.join("\n")} }.\n`,
    });
    if (response.status >= 300) failed.push(`${response.status} ${index}`);
  }
  return failed;
}

async function deleteCreatedInPage(context, page, argument) {
  let target = page && !page.isClosed() ? page : await context.newPage();
  let failed = await target.evaluate(deleteCreated, argument).catch(() => null);
  if (failed) return failed;
  target = await context.newPage();
  await target.goto("http://localhost:3000/");
  const restored = await target.waitForFunction(() => !!window.DO?.C?.Session?.isActive, null, { timeout: 15000 }).then(() => true, () => false);
  if (!restored) await new Auth(target).login();
  return target.evaluate(deleteCreated, argument);
}

async function deleteCreatedInExtension(context, argument) {
  const [worker] = context.serviceWorkers();
  return worker.evaluate(`(async () => {
    const func = ${deleteCreated.toString()};
    for (const tab of await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] })) {
      try {
        const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func, args: [${JSON.stringify(argument)}] });
        if (result) return result;
      }
      catch {}
    }
    return null;
  })()`);
}

async function removeCreated(context, page, created, { extension = false } = {}) {
  if (!created.size) return;
  const argument = { urls: [...created].sort((a, b) => b.length - a.length), webId: process.env.WEBID };
  try {
    const failed = extension ? await deleteCreatedInExtension(context, argument) : await deleteCreatedInPage(context, page, argument);
    if (!failed) console.warn(`[cleanup] no signed-in page to delete from: ${argument.urls.join(", ")}`);
    else if (failed.length) console.warn(`[cleanup] not deleted: ${failed.join(", ")}`);
  }
  catch (error) {
    console.warn(`[cleanup] ${argument.urls.length} resources left behind: ${error.message}`);
  }
}

export class ExtensionAuth {
  constructor(context, extensionId, page) {
    this.context = context;
    this.extensionId = extensionId;
    this.page = page;
  }

  async login() {
    let [sw] = this.context.serviceWorkers();
    if (!sw) sw = await this.context.waitForEvent("serviceworker", { timeout: 30000 });

    await sw.evaluate(async () => { await chrome.storage.local.clear(); });

    const tabId = await sw.evaluate(async (url) => {
      const [t] = await chrome.tabs.query({ url });
      return t.id;
    }, this.page.url());

    const csStart = Date.now();
    while (Date.now() - csStart < 10000) {
      const ok = await sw.evaluate(async (id) => {
        try { return !!(await chrome.tabs.sendMessage(id, { action: "dokieli.status" })); }
        catch { return false; }
      }, tabId);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 100));
    }

    await sw.evaluate(async (id) => {
      await chrome.scripting.insertCSS({ target: { tabId: id }, files: ["media/css/dokieli.css"] });
      const status = await chrome.tabs.sendMessage(id, { action: "dokieli.status" });
      if (!status?.injected) {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ["scripts/dokieli.bundle.js"] });
      }
      await chrome.tabs.sendMessage(id, { action: "dokieli.showSignin" });
    }, tabId);

    const dialog = this.page.locator("#user-identity-input");
    await dialog.waitFor({ state: "visible", timeout: 30000 });

    const solidProvider = dialog.locator('button.do-signin-provider[data-provider="solid"]');
    await solidProvider.click();
    await dialog.locator("#solid-provider-url").waitFor({ state: "visible" });
    await dialog.locator("#solid-provider-url").fill(process.env.IDP);

    const authPagePromise = this.context.waitForEvent("page", { timeout: 60000 });
    await dialog.locator('button.do-signin-provider-go[data-provider="solid"]').click();
    const authPage = await authPagePromise;
    authPage.on("console", (msg) => console.log(`[auth console] ${msg.type()}: ${msg.text()}`));
    await authPage.waitForLoadState("domcontentloaded");

    await authPage.waitForURL(/\.account\/login\/password\/?/, { timeout: 60000 });
    await authPage.locator("#email").waitFor({ state: "visible" });
    await authPage.locator("#email").fill(process.env.LOGIN_ID);
    await authPage.locator("#password").fill(process.env.LOGIN_PASSWORD);
    await authPage.locator("button[type=submit]").click();

    await authPage.waitForURL(/\.account\/oidc\/consent\/?/, { timeout: 60000 });
    await authPage.locator("button[type=submit]").waitFor({ state: "visible" });
    await authPage.locator("button[type=submit]").click();

    await authPage.waitForEvent("close", { timeout: 60000 }).catch(() => {});

    await base.expect.poll(() => this.#isolatedState(tabId), { timeout: 60000, intervals: [500, 1000] })
      .toMatchObject({ sessionActive: true });
    await base.expect.poll(() => this.#isolatedState(tabId), { timeout: 60000, intervals: [500, 1000] })
      .toMatchObject({ userIRI: base.expect.stringMatching(/^https?:\/\//) });

    return { tabId };
  }

  async #isolatedState(tabId) {
    const [sw] = this.context.serviceWorkers();
    const [{ result }] = await sw.evaluate(async (id) => {
      return await chrome.scripting.executeScript({
        target: { tabId: id },
        func: () => ({
          sessionActive: typeof DO !== "undefined" && !!DO.C?.Session?.isActive,
          userIRI: typeof DO !== "undefined" ? DO.C?.User?.IRI : null,
          userStorage: typeof DO !== "undefined" ? DO.C?.User?.Storage?.[0] || null : null,
          userOutbox: typeof DO !== "undefined" ? DO.C?.User?.Outbox?.[0] || null : null,
          hasTypeIndex: typeof DO !== "undefined" && !!DO.C?.User?.TypeIndex && Object.keys(DO.C.User.TypeIndex).length > 0,
        }),
      });
    }, tabId);
    return result;
  }
}

export const extensionTest = base.test.extend({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      headless: true,
      args: [
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`,
      ],
    });
    const created = trackCreated(context);
    await use(context);
    await removeCreated(context, null, created, { extension: true });
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent("serviceworker", { timeout: 60000 });
    await use(worker.url().split("/")[2]);
  },
  page: async ({ context }, use) => {
    const page = await context.newPage();
    page.on("console", (msg) => console.log(`[page console] ${msg.type()}: ${msg.text()}`));
    await page.goto("http://localhost:3000/tests/e2e/browser/html/test.html");
    await page.waitForLoadState("load");
    await use(page);
  },
  extensionAuth: async ({ context, extensionId, page }, use) => {
    await use(new ExtensionAuth(context, extensionId, page));
  },
});

export class Auth {
  constructor(page, isMobile) {
    this.page = page;
    this.isMobile = isMobile;
  }

  // Waits for the menu to show a signed-in user, which is what the WEBID
  // console line used to stand in for. A restored session never logs it.
  async waitForSignedIn() {
    await this.page.waitForFunction(() => !!window.DO?.C?.User?.IRI, null, {
      timeout: 60000,
    });
  }

  async login() {
    await this.page.goto("/");

    // dokieli wires up auth asynchronously; clicking through the provider
    // dialog before that lands leaves the "go" click doing nothing.
    await this.page.waitForFunction(() => window.DO?.C?.AuthReady === true, null, {
      timeout: 30000,
    });

    await this.page.locator("#document-menu > button").click();

    const signinbtn = "button.signin-user";
    await this.page.waitForSelector(signinbtn);
    await this.page.click(signinbtn);

    // Sign-in is a provider list now: pick Solid, then give it the issuer.
    const dialog = this.page.locator("#user-identity-input");
    await dialog.waitFor({ state: "visible" });
    await dialog.locator('button.do-signin-provider[data-provider="solid"]').click();
    await dialog.locator("#solid-provider-url").waitFor({ state: "visible" });
    await dialog.locator("#solid-provider-url").fill(process.env.IDP);
    await dialog.locator('button.do-signin-provider-go[data-provider="solid"]').click();
    // The click stores OIDC state before navigating; give it that beat.
    await this.page.waitForTimeout(1000);

    // account page to enter credentials and login

    await this.page.waitForURL(
      /https:\/\/[^/]+\/\.account\/(login\/password|oidc\/consent)\/?/,
      { timeout: 60000 }
    );

    if (/login\/password/.test(this.page.url())) {
      await this.page.waitForSelector("input#email");
      await this.page.fill("#email", process.env.LOGIN_ID);
      await this.page.fill("#password", process.env.LOGIN_PASSWORD);
      await this.page.click("button[type=submit]");

      await this.page.waitForURL(/https:\/\/[^/]+\/\.account\/oidc\/consent\/?/, {
        timeout: 60000,
      });
    }
    // wait until page fully loaded (last item to appear is ID)
    await this.page.waitForSelector('[id="client"]');


    // click authorize btn
    await this.page.waitForSelector("button[type=submit]");
    await this.page.click("button[type=submit]");
    


    // await redirect
    await this.page.waitForURL('**', { timeout: 60000 });  

    // wait to redirect to homepage
    await this.page.waitForURL("http://localhost:3000/");

    await this.waitForSignedIn();
  }
}

export const test = base.test.extend({
  page: async ({ browser }, use) => {
    // fresh context per test
    const context = await browser.newContext();
    const page = await context.newPage();
    const created = trackCreated(context);
    await use(page);
    await removeCreated(context, page, created);
    await context.close();
  },

  auth: async ({ page }, use) => {
    const auth = new Auth(page);
    await use(auth);
  },
});
export const expect = base.expect;
