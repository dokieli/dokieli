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

test.describe.configure({ mode: "serial" });

const about = "Testing dokieli profilee2eabout";
const website = "https://dokie.li/";
const interest = "https://en.wikipedia.org/wiki/Otter";

async function openProfile(page, auth) {
  await page.goto("/workspace/#profile");
  await auth.login();
  await page.goto("/workspace/#profile");
  await expect(page.locator("#profile-description")).toBeEnabled({ timeout: 30000 });
}

async function save(page, selector, value, requests = 1) {
  let seen = 0;
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().includes("/profile/card") && ++seen === requests, { timeout: 30000 });
  await page.locator(selector).fill(value);
  await page.locator(selector).blur();
  expect((await saved).ok()).toBe(true);
}

test("profile shows personal information, connected accounts and details", async ({ page, auth }) => {
  await openProfile(page, auth);

  await expect(page.locator("#profile-details h2")).toHaveText("Personal information");
  await expect(page.locator("#profile-name")).toHaveValue(/\S/);
  await expect(page.locator("#profile-accounts h2")).toHaveText("Connected accounts");
  await expect(page.locator("#profile-accounts button.connect-storage")).toBeVisible();
  await expect(page.locator("#profile-address dd a").first()).toHaveAttribute("href", process.env.WEBID);
});

test("about you, website and pronouns are saved to the profile", async ({ page, auth }) => {
  await openProfile(page, auth);

  const reset = async () => {
    await expect(page.locator("#profile-description")).toBeEnabled({ timeout: 30000 });
    if (await page.locator("#profile-description").inputValue()) await save(page, "#profile-description", "");
    if (await page.locator("#profile-homepage").inputValue()) await save(page, "#profile-homepage", "");
    if (await page.locator("#profile-pronouns").inputValue()) await save(page, "#profile-pronouns", "", 3);
  };

  try {
    await reset();
    await save(page, "#profile-description", about);
    await save(page, "#profile-homepage", website);
    await save(page, "#profile-pronouns", "they/them/theirs", 3);

    await page.reload();
    await expect(page.locator("#profile-description")).toHaveValue(about, { timeout: 30000 });
    await expect(page.locator("#profile-homepage")).toHaveValue(website);
    await expect(page.locator("#profile-pronouns")).toHaveValue("they/them/theirs");
  }
  finally {
    await reset();
  }
});

test("username is saved to the profile and shown in the account menu", async ({ page, auth }) => {
  await openProfile(page, auth);

  const previous = await page.locator("#profile-name").inputValue();
  const name = `dokieli e2e ${Date.now()}`;

  try {
    await save(page, "#profile-name", name);
    await expect(page.locator("#workspace-user-info button.account span").first()).toHaveText(name);

    await page.reload();
    await expect(page.locator("#profile-name")).toHaveValue(name, { timeout: 30000 });
  }
  finally {
    if (previous && await page.locator("#profile-name").inputValue() !== previous) await save(page, "#profile-name", previous);
  }
});

test("a photo is uploaded from the device and set on the profile", async ({ page, auth }) => {
  await openProfile(page, auth);

  const image = page.locator("#profile-photo img");
  const previous = await image.count() ? await image.getAttribute("src") : null;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  let uploaded;

  try {
    await page.locator("#profile-photo-file").setInputFiles({ name: "Me.PNG", mimeType: "image/png", buffer: png });
    await expect(image).toHaveAttribute("src", /\/profile\/profile-photo-\d+\.png$/, { timeout: 30000 });
    uploaded = await image.getAttribute("src");
    await expect(page.locator("#profile-photo p.error")).toHaveCount(0);
    expect((await page.request.get(uploaded)).status()).toBe(200);

    await page.reload();
    await expect(page.locator("#profile-description")).toBeEnabled({ timeout: 30000 });
    await expect(image).toHaveAttribute("src", uploaded);
  }
  finally {
    if (uploaded) {
      await page.evaluate(async ({ webid, uploaded, previous }) => {
        const img = "http://xmlns.com/foaf/0.1/img";
        const patch = { delete: `<${webid}> <${img}> <${uploaded}> .` };
        if (previous) patch.insert = `<${webid}> <${img}> <${previous}> .`;
        await DO.C.Storage.patchWithConneg(webid.split("#")[0], patch);
        await DO.C.Storage.delete(uploaded);
      }, { webid: process.env.WEBID, uploaded, previous });
    }
  }
});

test("a photo only its owner can see is pointed out, and the photo can be removed", async ({ page, auth }) => {
  await openProfile(page, auth);
  page.on("dialog", (dialog) => dialog.accept());

  const image = page.locator("#profile-photo img");
  const previous = await image.count() ? await image.getAttribute("src") : null;
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  let uploaded;

  await page.route(/\/profile\/profile-photo-\d+\.png$/, (route) => route.request().method() === "HEAD" && !route.request().headers().authorization
    ? route.fulfill({ status: 401 })
    : route.continue());

  try {
    await page.locator("#profile-photo-file").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: png });
    await expect(image).toHaveAttribute("src", /\/profile\/profile-photo-\d+\.png$/, { timeout: 30000 });
    uploaded = await image.getAttribute("src");

    await expect(page.locator("#profile-photo p.error")).toContainText("Your profile picture is not visible to everyone.");

    await page.locator("#profile-photo button.remove-photo").click();
    await expect(image).toHaveCount(0, { timeout: 30000 });
    const removed = uploaded;
    uploaded = null;
    await expect(page.locator("#profile-photo label")).toHaveText("Add photo");
    expect(await page.evaluate((url) => DO.C.Storage.head(url).then(() => 200, (error) => error.status ?? error.response?.status), removed)).toBe(404);
  }
  finally {
    await page.evaluate(async ({ webid, uploaded, previous }) => {
      const img = "http://xmlns.com/foaf/0.1/img";
      if (uploaded) {
        await DO.C.Storage.patchWithConneg(webid.split("#")[0], { delete: `<${webid}> <${img}> <${uploaded}> .` });
        await DO.C.Storage.delete(uploaded);
      }
      if (previous) await DO.C.Storage.patchWithConneg(webid.split("#")[0], { insert: `<${webid}> <${img}> <${previous}> .` });
    }, { webid: process.env.WEBID, uploaded, previous });
  }
});

test("an interest is added from a web address and removed", async ({ page, auth }) => {
  await openProfile(page, auth);

  const items = page.locator('form[data-list="interest"] li');
  const item = items.filter({ has: page.locator(`a[href="${interest}"]`) });

  try {
    await page.locator("#profile-interest").fill(interest);
    await page.locator("#profile-interest").press("Enter");
    await expect(item).toHaveCount(1, { timeout: 20000 });
    await expect(item.locator("a")).toHaveText("Otter");

    await page.reload();
    await expect(page.locator("#profile-description")).toBeEnabled({ timeout: 30000 });
    await expect(item).toHaveCount(1);
  }
  finally {
    if (await item.count()) {
      await item.locator("button.remove").click();
      await expect(item).toHaveCount(0, { timeout: 20000 });
    }
  }
});

async function clearSavedTheme(page) {
  await page.evaluate(async (webid) => {
    const file = DO.C.User.PreferencesFile?.[0];
    if (!file) return;
    const triple = `<${webid}> <http://www.w3.org/ns/ui#colorScheme> ?o .`;
    await DO.C.Storage.patchWithConneg(file, [{ delete: triple, where: triple }]).catch(() => {});
  }, process.env.WEBID);
}

test("the theme is saved to the preferences file and applied on sign in", async ({ page, auth }) => {
  await openProfile(page, auth);
  await page.goto("/workspace/#settings");
  await expect(page.locator("#do-theme-dark")).toBeVisible({ timeout: 30000 });

  const file = await page.evaluate(() => DO.C.User.PreferencesFile[0]);
  const saved = () => page.waitForResponse((response) => response.request().method() === "PATCH" && response.url() === file, { timeout: 30000 });
  const root = page.locator("html");

  try {
    const patched = saved();
    await page.check("#do-theme-dark");
    expect((await patched).ok()).toBe(true);

    const text = await page.evaluate((url) => DO.C.Storage.get(url, { "Accept": "text/turtle", "Cache-Control": "no-cache" }, { noCache: true }).then((response) => response.text()), file);
    expect(text).toMatch(/DarkColorScheme/);

    await page.route(file, (route) => (route.request().method() === "PATCH" ? route.abort() : route.fallback()));
    await page.check("#do-theme-light");
    await expect(root).toHaveAttribute("data-theme", "light");
    await page.unroute(file);

    await page.reload();
    await expect(root).toHaveAttribute("data-theme", "dark", { timeout: 30000 });
    await expect(page.locator("#do-theme-dark")).toBeChecked();
  }
  finally {
    await page.unroute(file).catch(() => {});
    await clearSavedTheme(page);
    const text = await page.evaluate((url) => DO.C.Storage.get(url, { "Accept": "text/turtle", "Cache-Control": "no-cache" }, { noCache: true }).then((response) => response.text()), file);
    expect(text).not.toMatch(/ColorScheme/);
  }
});

test("someone else's profile is shown read-only, and a data-only profile opens in the profile page", async ({ page }) => {
  await page.goto(`/workspace/#profile=${encodeURIComponent(process.env.WEBID)}`);

  await expect(page.locator("#profile-person h2 [property='schema:name']")).toHaveText(/\S/, { timeout: 30000 });
  await expect(page.locator(`#profile-person dd a[href="${process.env.WEBID}"]`)).toBeVisible();
  await expect(page.locator("#profile-view :is(input, textarea):visible")).toHaveCount(0);
  await expect(page.locator("#profile-person button.contact")).toHaveCount(0);

  await page.goto(`/#open=${process.env.WEBID.split("#")[0]}`);
  await expect(page).toHaveURL(new RegExp(`/workspace/#profile=${encodeURIComponent(process.env.WEBID).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`), { timeout: 30000 });
  await expect(page.locator("#profile-person")).toBeVisible({ timeout: 30000 });
});

test("a person is added to and removed from contacts from their profile", async ({ page, auth }) => {
  const person = "https://profilee2e.example/profile/card#me";
  await page.route("https://profilee2e.example/**", (route) => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*", "content-type": "text/turtle" },
    body: `@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<> a foaf:PersonalProfileDocument; foaf:primaryTopic <#me>.
<#me> a foaf:Person; foaf:name "Sam Profilee2e"; <http://schema.org/description> "Librarian."; foaf:interest <https://en.wikipedia.org/wiki/Chess>.`,
  }));
  const friend = "https://mutuale2e.example/profile/card#me";
  await page.route("https://mutuale2e.example/**", (route) => route.fulfill({
    status: 200,
    headers: { "access-control-allow-origin": "*", "content-type": "text/turtle" },
    body: `@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<> a foaf:PersonalProfileDocument; foaf:primaryTopic <#me>.
<#me> a foaf:Person; foaf:name "Fran Mutuale2e"; foaf:knows <${person}>.`,
  }));

  await openProfile(page, auth);
  await page.goto(`/workspace/#profile=${encodeURIComponent(person)}`);

  const contact = page.locator("#profile-person button.contact");
  await expect(page.locator("#profile-person h2")).toHaveText("Sam Profilee2e", { timeout: 30000 });
  await expect(page.locator("#profile-person ul li a")).toHaveText("Chess");

  try {
    await expect(contact).toHaveText("Add contact");
    await contact.click();
    await expect(contact).toHaveText("Remove contact", { timeout: 30000 });

    await page.locator("#workspace-nav a[href$='#contacts']").click();
    await expect(page.locator("#contacts-list ul.contacts li", { hasText: "Sam Profilee2e" })).toBeVisible({ timeout: 30000 });

    await page.goto(`/workspace/#profile=${encodeURIComponent(friend)}`);
    await expect(page.locator("#profile-person h2")).toHaveText("Fran Mutuale2e", { timeout: 30000 });
    await expect(page.locator("#profile-mutuals li a")).toHaveText("Sam Profilee2e", { timeout: 30000 });

    await page.goto(`/workspace/#profile=${encodeURIComponent(person)}`);
    await expect(page.locator("#profile-mutuals")).toBeHidden();

    await expect(contact).toHaveText("Remove contact", { timeout: 30000 });
    await contact.click();
    await expect(contact).toHaveText("Add contact", { timeout: 30000 });
    await page.locator("#workspace-nav a[href$='#contacts']").click();
    await expect(page.locator("#contacts-list ul.contacts")).toBeVisible();
    await expect(page.locator("#contacts-list ul.contacts li", { hasText: "Sam Profilee2e" })).toHaveCount(0);
  }
  finally {
    await page.goto(`/workspace/#profile=${encodeURIComponent(person)}`);
    await expect(contact).toHaveText(/contact/, { timeout: 30000 });
    if ((await contact.textContent())?.includes("Remove")) {
      await contact.click();
      await expect(contact).toHaveText("Add contact", { timeout: 30000 });
    }
  }
});

test("a profile shows keys and CV, and a message is sent to the person's inbox instead of showing it", async ({ page, auth }) => {
  const person = "https://messagee2e.example/profile/card#me";
  const posted = [];
  await page.route("https://messagee2e.example/**", (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      posted.push({ url: request.url(), body: request.postData() });
      return route.fulfill({ status: 201, headers: { "access-control-allow-origin": "*", "access-control-expose-headers": "Location", "location": "https://messagee2e.example/inbox/1" } });
    }
    return route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*", "content-type": "text/turtle" },
      body: `@prefix foaf: <http://xmlns.com/foaf/0.1/>.
<> a foaf:PersonalProfileDocument; foaf:primaryTopic <#me>.
<#me> a foaf:Person; foaf:name "Max Messagee2e";
  <http://www.w3.org/ns/ldp#inbox> </inbox/>;
  <http://w3id.org/roh#hasCV> </cv>;
  <http://xmlns.com/wot/0.1/hasKey> <#key>.
<#key> <http://xmlns.com/wot/0.1/fingerprint> "0ADFF0BACC9F"; <http://xmlns.com/wot/0.1/pubkeyAddress> </key.asc>.`,
    });
  });

  await openProfile(page, auth);
  await page.goto(`/workspace/#profile=${encodeURIComponent(person)}`);

  await expect(page.locator("#profile-person h2")).toHaveText("Max Messagee2e", { timeout: 30000 });
  await expect(page.locator("#profile-person dl")).not.toContainText("inbox");
  await expect(page.locator("#profile-person dd a[href='https://messagee2e.example/cv']")).toBeVisible();
  await expect(page.locator("#profile-person dd a[href='https://messagee2e.example/key.asc']")).toHaveText("PGP public key");
  await expect(page.locator("#profile-person dd code")).toHaveText("0ADFF0BACC9F");

  const form = page.locator("#profile-message");
  await expect(form).toBeHidden();
  await page.locator("#profile-person button.message").click();
  await form.locator("textarea").fill("Hello <Max>");
  await form.locator("button[type='submit']").click();

  await expect(form).toBeHidden({ timeout: 30000 });
  expect(posted).toHaveLength(1);
  expect(posted[0].url).toBe("https://messagee2e.example/inbox/");
  expect(posted[0].body).toContain("Hello");
  expect(posted[0].body).toContain(process.env.WEBID);
});

test("a key in the profile is listed in settings and removed from there", async ({ page, auth }) => {
  const webid = process.env.WEBID;
  const doc = webid.split("#")[0];
  const key = `${doc}#key-profilee2e`;
  const triples = `<${webid}> <https://w3id.org/security#verificationMethod> <${key}> .
<${key}> a <https://w3id.org/security#JsonWebKey> ; <https://w3id.org/security#controller> <${webid}> .`;
  const read = () => page.evaluate((url) => DO.C.Storage.get(url, { "Accept": "text/turtle", "Cache-Control": "no-cache" }, { noCache: true }).then((response) => response.text()), doc);

  await openProfile(page, auth);
  try {
    await page.evaluate(([url, insert]) => DO.C.Storage.patchWithConneg(url, [{ insert }]), [doc, triples]);
    await page.goto("/workspace/#settings");
    await page.reload();

    const item = page.locator("#document-keys-list > li", { has: page.locator(`a[href='${key}']`) });
    await expect(item).toBeVisible({ timeout: 30000 });
    await expect(item).toContainText("In your profile");
    await expect(item).toContainText("Public key only");

    page.once("dialog", (dialog) => dialog.accept());
    await item.locator("button.remove-key").click();
    await expect(item).toHaveCount(0, { timeout: 30000 });
    expect(await read()).not.toContain("key-profilee2e");
  }
  finally {
    await page.evaluate(async ([url, me, k]) => {
      for (const triple of [`<${me}> <https://w3id.org/security#verificationMethod> <${k}> .`, `<${k}> a <https://w3id.org/security#JsonWebKey> .`, `<${k}> <https://w3id.org/security#controller> <${me}> .`]) {
        await DO.C.Storage.patchWithConneg(url, [{ delete: triple, where: triple }]).catch(() => {});
      }
    }, [doc, webid, key]);
    expect(await read()).not.toContain("key-profilee2e");
  }
});
