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

import { JSDOM } from "jsdom";
import {
  getDocument,
  createFeedXML,
  createActivityHTML,
  addMessageToLog,
  insertDocumentLevelHTML,
  setDate,
  createDateHTML,
  getDocumentStatusHTML,
  getGraphData,
  serializeTableToText,
  createLanguageHTML,
  createInboxHTML,
  createTestSuiteHTML,
  createResourceTypeHTML,
  createPublicationStatusHTML,
  createInReplyToHTML,
  createRDFaHTML,
  createRDFaMarkObject,
  getReferenceLabel,
  useOnlineAssets,
  getSavePayload,
  isMarkdownTarget,
} from "../../src/doc";
import Config from "../../src/config";
import { registerBlobAsset, registerAuthResolvedBlob } from "../../src/editor/utils/imageAssets.js";
import MockGrapoi from "../utils/mockGrapoi";
import rdf from "rdf-ext";
import { vi } from "vitest";
import { i18n } from '../../src/i18n.js';

const ns = Config.ns;

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

vi.mock(import("../../src/util"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    generateAttributeId: vi.fn().mockReturnValue("generated-id"),
  };
});

const htmlContent = `
<!DOCTYPE html>
<html lang="en" xml:lang="en" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <title></title>
    <meta content="width=device-width, initial-scale=1" name="viewport" />
    <link href="https://dokie.li/media/css/basic.css" media="all" rel="stylesheet" title="Basic" />
    <link href="https://dokie.li/media/css/dokieli.css" media="all" rel="stylesheet" />
    <script src="https://dokie.li/scripts/dokieli.js"></script>
  </head>

  <body about="" prefix="rdf: http://www.w3.org/1999/02/22-rdf-syntax-ns# rdfs: http://www.w3.org/2000/01/rdf-schema# owl: http://www.w3.org/2002/07/owl# xsd: http://www.w3.org/2001/XMLSchema# rdfa: http://www.w3.org/ns/rdfa# dcterms: http://purl.org/dc/terms/ dctypes: http://purl.org/dc/dcmitype/ foaf: http://xmlns.com/foaf/0.1/ pimspace: http://www.w3.org/ns/pim/space# skos: http://www.w3.org/2004/02/skos/core# prov: http://www.w3.org/ns/prov# mem: http://mementoweb.org/ns# qb: http://purl.org/linked-data/cube# schema: http://schema.org/ void: http://rdfs.org/ns/void# rsa: http://www.w3.org/ns/auth/rsa# cert: http://www.w3.org/ns/auth/cert# wgs: http://www.w3.org/2003/01/geo/wgs84_pos# bibo: http://purl.org/ontology/bibo/ sioc: http://rdfs.org/sioc/ns# doap: http://usefulinc.com/ns/doap# dbr: http://dbpedia.org/resource/ dbp: http://dbpedia.org/property/ sio: http://semanticscience.org/resource/ opmw: http://www.opmw.org/ontology/ deo: http://purl.org/spar/deo/ doco: http://purl.org/spar/doco/ cito: http://purl.org/spar/cito/ fabio: http://purl.org/spar/fabio/ oa: http://www.w3.org/ns/oa# as: https://www.w3.org/ns/activitystreams# ldp: http://www.w3.org/ns/ldp# solid: http://www.w3.org/ns/solid/terms# acl: http://www.w3.org/ns/auth/acl# earl: http://www.w3.org/ns/earl# spec: http://www.w3.org/ns/spec# odrl: http://www.w3.org/ns/odrl/2/ dio: https://w3id.org/dio# rel: https://www.w3.org/ns/iana/link-relations/relation#" typeof="schema:CreativeWork prov:Entity">
    <main>
      <article about="" typeof="schema:Article">
        <p><code id="foo">&lt;script id="meta-json-ld" type="application/ld+json" title="JSON-LD"&gt;&lt;/script&gt;</code>.</p>
      </article>
    </main>
  </body>
</html>
`;
function normalizeHTML(html) {
  return new JSDOM(html).serialize().replace(/\s+/g, " ").trim();
}
// const dom = new JSDOM(htmlContent.trim(), { url: "https://example.com/" });

// global.window = dom.window;
// global.document = dom.window.document;

beforeAll(() => {
  global.Config = {
    ArticleNodeSelectors: ["article", "section"],
    DocumentItems: ["doc-item"],
  };
  const localStorageMock = (() => {
    let store = {};
    return {
      getItem(key) {
        return store[key] || null;
      },
      setItem(key, value) {
        store[key] = String(value);
      },
      removeItem(key) {
        delete store[key];
      },
      clear() {
        store = {};
      },
    };
  })();

  Object.defineProperty(global, "localStorage", {
    value: localStorageMock,
  });
});

describe("getDocument", () => {
  it("returns document as string", () => {
    document.documentElement.innerHTML = `
      <head></head>
      <body></body>
    `;

    const result = getDocument(document.documentElement);

    expect(result).toContain("<!DOCTYPE html>");
    expect(result).toContain(
      '<html lang="en"'
    );
  });

  it("unwraps peer selection decorations but keeps their text", () => {
    document.documentElement.innerHTML = `
      <head></head>
      <body><main><article><p>Hello <span class="yjs-selection">shared</span> world</p></article></main></body>
    `;

    const result = getDocument(document.documentElement);

    expect(result).not.toContain("yjs-selection");
    expect(result).toContain("Hello shared world");
  });

  it("removes every editor wrapper, e.g., one saved earlier inside the live one, and leaves widgets' editors to their widget", () => {
    document.documentElement.innerHTML = `
      <head></head>
      <body><aside class="do"><div class="ProseMirror"><p>Draft comment</p></div></aside><main><article><div class="ProseMirror" contenteditable="true"><div class="ProseMirror" translate="no"><h1>Title</h1><p>Text</p></div></div></article></main></body>
    `;

    const result = getDocument(document.documentElement);

    expect(result.match(/ProseMirror/g)?.length).toBe(1);
    expect(new DOMParser().parseFromString(result, 'text/html').querySelector('article > h1').textContent).toBe('Title');
  });

  it("gives images shown from local copies their address", () => {
    Config.DocumentURL = "https://alice.example/notes/article.html";
    registerBlobAsset("blob:https://alice.example/inserted", { name: "Bike Ride.png", type: "image/png" });
    registerAuthResolvedBlob("blob:https://alice.example/private", "https://alice.example/notes/article/media/images/car.png");
    document.documentElement.innerHTML = `
      <head></head>
      <body><main><article><p><span class="do editor-image-resize"><img alt="A bike" src="blob:https://alice.example/inserted" /></span><img alt="A car" src="blob:https://alice.example/private" /></p></article></main></body>
    `;

    const result = getDocument(document.documentElement);

    expect(result).not.toContain("blob:");
    expect(result).toContain('src="article/media/images/bike-ride.png"');
    expect(result).toContain('src="https://alice.example/notes/article/media/images/car.png"');
    expect(document.querySelector('img').getAttribute('src')).toBe("blob:https://alice.example/inserted");
  });

  it("makes the main article the document's description, unless its RDFa says something else", () => {
    const saved = body => {
      document.documentElement.innerHTML = `<head></head><body>${body}</body>`;
      return new DOMParser().parseFromString(getDocument(document.documentElement), 'text/html').querySelector('article');
    };

    const article = saved('<main><article dir="auto"><h1 property="schema:name">Notes</h1></article></main>');
    expect(['about', 'datatype', 'property'].map(name => article.getAttribute(name))).toEqual(['', 'rdf:HTML', 'schema:description']);
    expect(saved('<main><article about="" datatype="rdf:HTML" property="schema:description"><p>Once</p></article></main>').getAttribute('property')).toBe('schema:description');
    expect(saved('<main><article about="" typeof="schema:Article"><p>A</p></article></main>').getAttribute('property')).toBe('schema:description');
    expect(saved('<main><article about="#review" typeof="schema:Review"><p>A</p></article></main>').hasAttribute('property')).toBe(false);
    expect(saved('<main><article typeof="schema:Review"><p>A</p></article></main>').hasAttribute('property')).toBe(false);
    expect(saved('<main><article property="schema:articleBody"><p>A</p></article></main>').getAttribute('property')).toBe('schema:articleBody');
  });
});

describe("createFeedXML", () => {
  const feed = {
    language: "en",
    title: "Test Feed",
    self: "https://example.com/feed",
    origin: "https://example.com",
    description: "Test feed description",
    author: {
      uri: "https://example.com/author",
      name: "Author Name",
    },
    items: {
      "https://example.com/item1": {
        title: "Item 1",
        description: "Description of item 1",
        published: "2024-10-17T10:00:00Z",
        updated: "2024-10-17T11:00:00Z",
        author: [
          {
            uri: "https://example.com/author",
            name: "Author Name",
            email: "author@example.com",
          },
        ],
      },
      "https://example.com/item2": {
        title: "Item 2",
        description: "Description of item 2",
        updated: "2024-10-16T10:00:00Z",
      },
    },
  };

  it("creates Atom XML feed", () => {
    const result = createFeedXML(feed, { contentType: "application/atom+xml" });
    const year = new Date().getFullYear();

    expect(result).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
    expect(result).toContain("<title>Test Feed</title>");
    expect(result).toContain(
      '<link href="https://example.com/feed" rel="self" />'
    );
    expect(result).toContain(
      `<rights>Copyright ${year} Author Name . Rights and license are feed only.</rights>`
    );
    expect(result).toContain(
      '<generator uri="https://dokie.li/#i">dokieli</generator>'
    );

    expect(result).toContain("<entry>");
    expect(result).toContain("<id>https://example.com/item1</id>");
    expect(result).toContain("<title>Item 1</title>");
    expect(result).toContain("<published>2024-10-17T10:00:00Z</published>");
    expect(result).toContain("<updated>2024-10-17T11:00:00Z</updated>");
    expect(result).toContain("<author>");
    expect(result).toContain("<name>Author Name</name>");
    expect(result).toContain("<email>author@example.com</email>");
    expect(result).toContain("</entry>");

    expect(result).toContain("<entry>");
    expect(result).toContain("<id>https://example.com/item2</id>");
    expect(result).toContain("<title>Item 2</title>");
    expect(result).toContain("<updated>2024-10-16T10:00:00Z</updated>");
    expect(result).toContain("</entry>");
  });

  it("creates RSS XML feed", () => {
    const result = createFeedXML(feed, { contentType: "application/rss+xml" });
    const year = new Date().getFullYear();

    expect(result).toContain('<?xml version="1.0" encoding="utf-8"?>');
    expect(result).toContain(
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">'
    );
    expect(result).toContain("<channel>");
    expect(result).toContain("<title>Test Feed</title>");
    expect(result).toContain("<link>https://example.com</link>");
    expect(result).toContain(
      "<description>Test feed description</description>"
    );
    expect(result).toContain(
      `<copyright>Copyright ${year} Author Name . Rights and license are feed only.</copyright>`
    );
    expect(result).toContain("<generator>https://dokie.li/#i</generator>");

    expect(result).toContain("<item>");
    expect(result).toContain("<guid>https://example.com/item1</guid>");
    expect(result).toContain("<title>Item 1</title>");
    expect(result).toContain(
      "<pubDate>Thu, 17 Oct 2024 11:00:00 GMT</pubDate>"
    );
    expect(result).toContain(
      "<description>Description of item 1</description>"
    );
    expect(result).toContain(
      "<author>author@example.com (Author Name)</author>"
    );
    expect(result).toContain("</item>");

    expect(result).toContain("<item>");
    expect(result).toContain("<guid>https://example.com/item2</guid>");
    expect(result).toContain("<title>Item 2</title>");
    expect(result).toContain(
      "<pubDate>Wed, 16 Oct 2024 10:00:00 GMT</pubDate>"
    );
    expect(result).toContain(
      "<description>Description of item 2</description>"
    );
    expect(result).toContain("</item>");
  });
});

describe("createActivityHTML", () => {
  it("createActivityHTML returns correct HTML structure", () => {
    const o = {
      type: ["as:Create", "schema:Person"],
      object: "https://example.com/object",
      objectTypes: ["as:Note"],
      objectLicense: "https://example.com/license",
      inReplyTo: "https://example.com/replyTo",
      context: "https://example.com/context",
      target: "https://example.com/target",
      summary: "This is a summary",
      content: "This is content",
      to: "https://example.com/to",
    };

    const result = createActivityHTML(o);

    expect(result).toContain("<h1>Notification: Created</h1>");
    expect(result).toContain('typeof="as:Create"');
    expect(result).toContain('property="as:object"');
    expect(result).toContain('property="as:summary"');
    expect(result).toContain('property="as:inReplyTo"');
  });
});

describe("addMessageToLog", () => {
  it("addMessageToLog adds a message with dateTime to Config.MessageLog", () => {
    const Config = { MessageLog: [] };

    const message = { content: "New message" };
    addMessageToLog(message, Config.MessageLog);

    expect(Config.MessageLog.length).toBe(1);
    expect(Config.MessageLog[0]).toHaveProperty("dateTime");
    expect(Config.MessageLog[0].content).toBe("New message");
  });
});


// describe("insertDocumentLevelHTML", () => {
//   document = dom.window.document;
//   dom.window.Config = {
//     DocumentItems: ["doc-item"],
//   };
//   const rootNode = document.body;

//   it("should insert HTML after the identified document node", () => {
//     insertDocumentLevelHTML(rootNode, "<p>New Content</p>", { id: "doc-item" });
//     expect(rootNode.innerHTML).toContain("<p>New Content</p>");
//   });

//   it("should insert HTML at the beginning when no matching document item is found", () => {
//     insertDocumentLevelHTML(rootNode, "<p>New Content</p>", {
//       id: "non-existent",
//     });
//     expect(rootNode.innerHTML).toContain("<p>New Content</p>");
//   });
// });

describe("setDate", () => {
  it("should update an existing time element with the correct datetime", () => {
    const d = new JSDOM(`
      <div id="rootNode">
        <div id="document-created">
          <time datetime="2023-01-01"></time>
        </div>
      </div>
    `);
    const rootNode = d.window.document.getElementById("rootNode");

    setDate(rootNode, {
      datetime: new Date("2024-10-15T00:00:00Z"),
      id: "document-created",
    });

    const timeNode = rootNode.querySelector("time");
    expect(timeNode.getAttribute("datetime")).toBe("2024-10-15T00:00:00.000Z");
    expect(timeNode.textContent).toBe("10/15/2024");
  });

  it("should insert new time HTML if no existing time element is found", () => {
    const d = new JSDOM(
      `<div id="rootNode"><div id="document-created"></div></div>`
    );
    const rootNode = d.window.document.getElementById("rootNode");

    setDate(rootNode, {
      datetime: new Date("2024-10-15T00:00:00Z"),
      id: "document-created",
    });

    expect(rootNode.innerHTML).toContain(
      '<time datetime="2024-10-15T00:00:00.000Z">10/15/2024</time>'
    );
  });
});

describe("createDateHTML", () => {
  it("should create HTML with default values when no options are provided", () => {
    const result = createDateHTML();
    expect(result).toContain('<time datetime="');
    expect(result).toContain("<dt>Created</dt>");
  });

  it("should create HTML with provided options", () => {
    const options = {
      id: "document-published",
      class: "test-class",
      datetime: new Date("2024-10-15T00:00:00Z"),
      property: "schema:datePublished",
    };
    const result = createDateHTML(options);
    expect(result).toContain('id="document-published"');
    expect(result).toContain('class="test-class"');
    expect(result).toContain('datetime="2024-10-15T00:00:00.000Z"');
    expect(result).toContain("<dt>Published</dt>");
  });

  it("should create time element without property if not provided", () => {
    const options = {
      datetime: new Date("2024-10-15T00:00:00Z"),
    };
    const result = createDateHTML(options);
    expect(result).toContain('<time datetime="2024-10-15T00:00:00.000Z">');
    expect(result).toContain('2024');
    expect(result).toMatch(
      /<time datetime="2024-10-15T00:00:00\.000Z">.*<\/time>/
    );
  });

  it("should create time element with property if provided", () => {
    const options = {
      property: "schema:dateCreated",
      datetime: new Date("2024-10-15T00:00:00Z"),
    };
    const result = createDateHTML(options);
    expect(result).toContain(
      '<time content="2024-10-15T00:00:00.000Z" datatype="xsd:dateTime" datetime="2024-10-15T00:00:00.000Z" property="schema:dateCreated">10/15/2024</time>'
    );
  });
});

describe("getDocumentStatusHTML", () => {
  const rootNode = document.createElement("div");
  document.body.appendChild(rootNode);
  it("should generate correct HTML for create mode", () => {
    const options = { mode: "create" };
    const resultHTML = getDocumentStatusHTML(rootNode, options);

    expect(resultHTML).toContain(
      '<dl id="document-status"><dt>Document Status</dt><dd><span></span></dd></dl>'
    );
  });

  it("should generate correct HTML for update mode", () => {
    const createOptions = {
      mode: "create",
      id: "document-status",
    };
    getDocumentStatusHTML(rootNode, createOptions);

    const updateOptions = {
      mode: "update",
      id: "document-status",
    };
    const resultHTML = getDocumentStatusHTML(rootNode, updateOptions);

    expect(resultHTML).toContain(
      '<dl id="document-status"><dt>Document Status</dt><dd><span></span></dd></dl>'
    );
  });

  it("should generate correct HTML for delete mode", () => {
    const createOptions = {
      mode: "create",
      id: "document-status",
    };
    getDocumentStatusHTML(rootNode, createOptions);

    const deleteOptions = {
      mode: "delete",
      id: "document-status",
    };
    const resultHTML = getDocumentStatusHTML(rootNode, deleteOptions);

    expect(resultHTML).toBe("");
  });

  it("should handle default options correctly", () => {
    const options = {};
    const resultHTML = getDocumentStatusHTML(rootNode, options);

    expect(resultHTML).toContain(
      '<dl id="document-status"><dt>Document Status</dt><dd><span></span></dd></dl>'
    );
  });
});

describe("getGraphData", () => {
  const Config = {
    Vocab: {
      ldpRDFSource: { "@id": "http://www.w3.org/ns/ldp#RDFSource" },
      memMemento: { "@id": "http://example.com/memMemento" },
      memOriginalResource: { "@id": "http://example.com/memOriginalResource" },
    },
    DocumentURL: "http://example.com/document",
    Resource: {},
  };

  it("should return correct graph data information", () => {
    const data = [
      {
        subject: "http://example.com/document",
        predicate: ns.rdf.type.value,
        object: "http://www.w3.org/ns/ldp#RDFSource",
      },
    ];

    const s = new MockGrapoi(data);

    const options = { subjectURI: "http://example.com/document" };

    const result = getGraphData(s, options);

    expect(result).toHaveProperty("graph", s);
  });
});

describe("serializeTableToText", () => {
  it("should serialize table with thead and tbody into text format", () => {
    document.body.innerHTML = `
      <table>
        <thead>
          <tr><th>Header 1</th><th>Header 2</th></tr>
        </thead>
        <tbody>
          <tr><td>Data 1</td><td>Data 2</td></tr>
          <tr><td>Data 3</td><td>Data 4</td></tr>
        </tbody>
      </table>
    `;

    const table = document.querySelector("table");

    const result = serializeTableToText(table);

    expect(result).toContain("Header 1");
    expect(result).toContain("Data 1");
    expect(result).toContain("Data 3");
    expect(result).toContain("Data 4");
  });

  it("should handle multiple tbodies correctly", () => {
    document.body.innerHTML = `
      <table>
        <thead>
          <tr><th>Header 1</th><th>Header 2</th></tr>
        </thead>
        <tbody>
          <tr><td>Data 1</td><td>Data 2</td></tr>
        </tbody>
        <tbody>
          <tr><td>Data 3</td><td>Data 4</td></tr>
        </tbody>
      </table>
    `;

    const table = document.querySelector("table");

    const result = serializeTableToText(table);

    expect(result).toContain("Data 1");
    expect(result).toContain("Data 3");
    expect(result).toContain("Data 4");
    expect(result.split("\n").length).toBeGreaterThan(1);
  });

  it("should return an empty string for tables without tbody", () => {
    document.body.innerHTML = `
      <table>
        <thead>
          <tr><th>Header 1</th><th>Header 2</th></tr>
        </thead>
      </table>
    `;

    const table = document.querySelector("table");

    const result = serializeTableToText(table);

    expect(result).toContain("Header 1");
    expect(result).not.toContain("Data");
  });
});

describe("createLanguageHTML", () => {
  it("returns correct HTML for known language", () => {
    const html = createLanguageHTML("en");
    expect(normalizeHTML(html)).toContain("English");
    expect(html).toContain("dcterms:language");
  });

  it("returns empty string for missing language", () => {
    expect(createLanguageHTML()).toBe("");
  });
});

describe("createInboxHTML", () => {
  it("creates inbox HTML with correct rel", () => {
    const html = createInboxHTML("https://example.org/inbox");
    expect(html).toContain("ldp:inbox");
    expect(html).toContain("https://example.org/inbox");
  });
});
describe("createInReplyToHTML", () => {
  it("creates correct in-reply-to HTML", () => {
    const html = createInReplyToHTML("https://example.org/comment/1");
    expect(html).toContain("as:inReplyTo");
  });
});

describe("createPublicationStatusHTML", () => {
  it("renders status with known label", () => {
    const html = createPublicationStatusHTML(
      "http://purl.org/spar/pso/published"
    );
    expect(html).toContain("Published");
    expect(html).toContain("pso:withStatus");
  });
});

describe("createResourceTypeHTML", () => {
  it("renders resource type", () => {
    const html = createResourceTypeHTML("http://schema.org/Article");
    expect(html).toContain("Article");
    expect(html).toContain("rdf:type");
  });
});

describe("createTestSuiteHTML", () => {
  it("renders test suite HTML", () => {
    const html = createTestSuiteHTML("https://example.org/tests");
    expect(html).toContain("spec:testSuite");
  });
});

describe("getReferenceLabel", () => {
  it("returns # if motivatedBy is empty or unknown", () => {
    expect(getReferenceLabel("")).toBe("#");
    expect(getReferenceLabel(null)).toBe("#");
    expect(getReferenceLabel("unknown")).toBe("#");
  });

  it("returns prefix label if motivatedBy is full URI with # fragment", () => {
    expect(getReferenceLabel("http://www.w3.org/ns/oa#commenting")).toBe(
      Config.MotivationSign['oa:commenting']
    );
    expect(getReferenceLabel("http://www.w3.org/ns/oa#linking")).toBe(Config.MotivationSign['oa:linking']);
  });

  it("returns label directly if motivatedBy is known prefix", () => {
    expect(getReferenceLabel("oa:commenting")).toBe(Config.MotivationSign['oa:commenting']);
  });
});

describe("createRDFaMarkObject", () => {
  it("returns correct element and attributes with defaults", () => {
    const input = {};
    const result = createRDFaMarkObject(input);

    expect(result.element).toBe("a");
    expect(result.attrs.about).toMatch("generated-id");
    expect(result.attrs.property).toBe("rdfs:label");
    expect(result.attrs.lang).toBeUndefined();
    expect(result.attrs["xml:lang"]).toBeUndefined();
    expect(result.attrs.datatype).toBeUndefined();
  });

  it("uses time element if datatype is xsd:dateTime", () => {
    const input = { datatype: "xsd:dateTime" };
    const result = createRDFaMarkObject(input);

    expect(result.element).toBe("time");
  });

  it("uses span element if href is empty string", () => {
    const input = { href: "" };
    const result = createRDFaMarkObject(input);

    expect(result.element).toBe("span");
  });

  it("sets datatype to undefined if lang is present", () => {
    const input = { lang: "en", datatype: "someType" };
    const result = createRDFaMarkObject(input);

    expect(result.attrs.lang).toBe("en");
    expect(result.attrs["xml:lang"]).toBe("en");
    expect(result.attrs.datatype).toBeUndefined();
  });

  it("sets all attributes correctly when provided", () => {
    const input = {
      about: "aboutVal",
      resource: "resourceVal",
      typeof: "typeOfVal",
      rel: "relVal",
      property: "propVal",
      href: "http://example.com",
      content: "contentVal",
      lang: "fr",
      datatype: "datatypeVal",
    };
    const result = createRDFaMarkObject(input);

    expect(result.attrs.about).toBe("aboutVal");
    expect(result.attrs.resource).toBe("resourceVal");
    expect(result.attrs["typeof"]).toBe("typeOfVal");
    expect(result.attrs.rel).toBe("relVal");
    expect(result.attrs.property).toBe("propVal");
    expect(result.attrs.href).toBe("http://example.com");
    expect(result.attrs.content).toBe("contentVal");
    expect(result.attrs.lang).toBe("fr");
    expect(result.attrs["xml:lang"]).toBe("fr");
    expect(result.attrs.datatype).toBeUndefined(); // because lang present
  });
});

describe("createRDFaHTML", () => {
  it("returns span element if no datatype and href is empty string", () => {
    const r = {
      href: "",
      rel: "",
      about: "",
      property: "",
      resource: "",
      content: "",
      lang: "",
      datatype: "",
      typeOf: "",
    };
    const html = createRDFaHTML(r, "");
    expect(html.startsWith("<span")).toBe(true);
  });

  it("returns time element if datatype is xsd:dateTime", () => {
    const r = { datatype: "xsd:dateTime", textContent: "2023-01-01T00:00:00Z" };
    const html = createRDFaHTML(r, "");
    expect(html.startsWith("<time")).toBe(true);
    expect(html).toContain("2023-01-01T00:00:00Z");
  });

  it("creates expanded HTML with defaults when about and property are missing", () => {
    const r = {
      rel: "relVal",
      href: "http://example.com",
      resource: "resVal",
      content: "contVal",
      lang: "en",
      datatype: "",
      typeOf: "typeOfVal",
      textContent: "text",
    };
    const html = createRDFaHTML(r, "expanded");

    expect(html).toContain('rel="relVal"');
    expect(html).toContain('href="http://example.com"');
    expect(html).toContain('resource="resVal"');
    expect(html).toContain('content="contVal"');
    expect(html).toContain('lang="en"');
    expect(html).toContain('xml:lang="en"');
    expect(html).toContain('property="rdfs:label"'); // default property
    expect(html).toContain('typeof="typeOfVal"');
    expect(html).toContain("text</a>");
  });

  it("creates expanded HTML with provided about and property", () => {
    const r = {
      about: "aboutVal",
      property: "propVal",
      rel: "relVal",
      href: "link",
      textContent: "abc",
    };
    const html = createRDFaHTML(r, "expanded");

    expect(html).toContain('about="aboutVal"');
    expect(html).toContain('property="propVal"');
    expect(html).toContain('rel="relVal"');
    expect(html).toContain('href="link"');
    expect(html).toContain("abc</a>");
  });
});

function getResourceInfoODRLPolicies(s) {
  var info = {};
  info["odrl"] = {};

  var policy = s.out(ns.odrl.hasPolicy);

  policy.values.forEach((policyIRI) => {
    info["odrl"][policyIRI] = {};

    var policyGraph = s.node(rdf.namedNode(policyIRI));
    var policyTypes = policyGraph.out(ns.rdf.type).values;

    info["odrl"][policyIRI]["rdftype"] = policyTypes;

    policyTypes.forEach((pT) => {
      if (pT == ns.odrl.Offer.value) {
        var permissions = policyGraph.out(ns.odrl.permission).values;

        permissions.forEach((permissionIRI) => {
          info["odrl"][policyIRI]["permission"] = {};
          info["odrl"][policyIRI]["permission"][permissionIRI] = {};

          var permissionGraph = s.node(rdf.namedNode(permissionIRI));

          var permissionAssigner = permissionGraph.out(ns.odrl.assigner).values;
          info["odrl"][policyIRI]["permission"][permissionIRI]["action"] = info[
            "odrl"
          ]["permissionAssigner"] = permissionAssigner;

          var permissionActions = permissionGraph.out(ns.odrl.action).values;
          info["odrl"][policyIRI]["permission"][permissionIRI]["action"] = info[
            "odrl"
          ]["permissionActions"] = permissionActions;
        });
      }

      if (pT == ns.odrl.Agreement.value) {
        var prohibition = policyGraph.out(ns.odrl.prohibition).values;

        prohibition.forEach((prohibitionIRI) => {
          info["odrl"][policyIRI]["prohibition"] = {};
          info["odrl"][policyIRI]["prohibition"][prohibitionIRI] = {};

          var prohibitionGraph = s.node(rdf.namedNode(prohibitionIRI));

          var prohibitionAssigner = prohibitionGraph.out(
            ns.odrl.assigner
          ).values;
          info["odrl"][policyIRI]["prohibition"][prohibitionIRI]["action"] =
            info["odrl"]["prohibitionAssigner"] = prohibitionAssigner;

          var prohibitionAssignee = prohibitionGraph.out(
            ns.odrl.assignee
          ).values;
          info["odrl"][policyIRI]["prohibition"][prohibitionIRI]["action"] =
            info["odrl"]["prohibitionAssignee"] = prohibitionAssignee;

          var prohibitionActions = prohibitionGraph.out(ns.odrl.action).values;
          info["odrl"][policyIRI]["prohibition"][prohibitionIRI]["action"] =
            info["odrl"]["prohibitionActions"] = prohibitionActions;
        });
      }
    });
  });

  return info["odrl"];
}

describe("getResourceInfoODRLPolicies with MockGrapoi", () => {
  it("processes Offer policies with permissions correctly", () => {
    const policyIRI = "http://example.org/policy/1";
    const permissionIRI = "http://example.org/permission/1";

    const s = new MockGrapoi([
      {
        subject: { value: "root" },
        predicate: ns.odrl.hasPolicy,
        object: { value: policyIRI },
      },
      {
        subject: { value: policyIRI },
        predicate: ns.rdf.type,
        object: { value: ns.odrl.Offer.value },
      },
      {
        subject: { value: policyIRI },
        predicate: ns.odrl.permission,
        object: { value: permissionIRI },
      },

      {
        subject: { value: permissionIRI },
        predicate: ns.odrl.assigner,
        object: { value: "assigner1" },
      },
      {
        subject: { value: permissionIRI },
        predicate: ns.odrl.action,
        object: { value: "action1" },
      },
      {
        subject: { value: permissionIRI },
        predicate: ns.odrl.action,
        object: { value: "action2" },
      },
    ]);

    s.node("root");

    const info = getResourceInfoODRLPolicies(s);

    expect(info[policyIRI].rdftype).toEqual([ns.odrl.Offer.value]);
    expect(Object.keys(info[policyIRI].permission)).toContain(permissionIRI);
    expect(info[policyIRI].permission[permissionIRI].action).toEqual([
      "action1",
      "action2",
    ]);
    expect(info.permissionAssigner).toEqual(["assigner1"]);
    expect(info.permissionActions).toEqual(["action1", "action2"]);
  });

  it("processes Agreement policies with prohibitions correctly", () => {
    const policyIRI = "http://example.org/policy/2";
    const prohibitionIRI = "http://example.org/prohibition/1";

    const s = new MockGrapoi([
      {
        subject: { value: "root" },
        predicate: ns.odrl.hasPolicy,
        object: { value: policyIRI },
      },
      {
        subject: { value: policyIRI },
        predicate: ns.rdf.type,
        object: { value: ns.odrl.Agreement.value },
      },
      {
        subject: { value: policyIRI },
        predicate: ns.odrl.prohibition,
        object: { value: prohibitionIRI },
      },

      {
        subject: { value: prohibitionIRI },
        predicate: ns.odrl.assigner,
        object: { value: "prohibitionAssigner1" },
      },
      {
        subject: { value: prohibitionIRI },
        predicate: ns.odrl.assignee,
        object: { value: "prohibitionAssignee1" },
      },
      {
        subject: { value: prohibitionIRI },
        predicate: ns.odrl.action,
        object: { value: "prohibitionAction1" },
      },
      {
        subject: { value: prohibitionIRI },
        predicate: ns.odrl.action,
        object: { value: "prohibitionAction2" },
      },
    ]);

    s.node("root");

    const info = getResourceInfoODRLPolicies(s);

    expect(info[policyIRI].rdftype).toEqual([ns.odrl.Agreement.value]);
    expect(Object.keys(info[policyIRI].prohibition)).toContain(prohibitionIRI);
    expect(info[policyIRI].prohibition[prohibitionIRI].action).toEqual([
      "prohibitionAction1",
      "prohibitionAction2",
    ]);
    expect(info.prohibitionAssigner).toEqual(["prohibitionAssigner1"]);
    expect(info.prohibitionAssignee).toEqual(["prohibitionAssignee1"]);
    expect(info.prohibitionActions).toEqual([
      "prohibitionAction1",
      "prohibitionAction2",
    ]);
  });

  it("returns empty object if no policies", () => {
    const s = new MockGrapoi([]);
    s.node("root");

    const info = getResourceInfoODRLPolicies(s);

    expect(info).toEqual({});
  });
  it("skips unknown policy types", () => {
    const policyIRI = "http://example.org/policy/3";

    const s = new MockGrapoi([
      {
        subject: { value: "root" },
        predicate: ns.odrl.hasPolicy,
        object: { value: policyIRI },
      },
      {
        subject: { value: policyIRI },
        predicate: ns.rdf.type,
        object: { value: "http://example.org/UnknownPolicyType" },
      },
    ]);

    s.node("root");

    const info = getResourceInfoODRLPolicies(s);

    expect(info[policyIRI].rdftype).toEqual([
      "http://example.org/UnknownPolicyType",
    ]);
    expect(info[policyIRI].permission).toBeUndefined();
    expect(info[policyIRI].prohibition).toBeUndefined();
  });
});

describe('getResourceTypeOptionsHTML', () => {
  it('lists the resource types in alphabetical order of their labels, the questionnaire included', async () => {
    const { getResourceTypeOptionsHTML } = await import('../../src/doc.js');
    const select = document.createElement('select');
    select.innerHTML = getResourceTypeOptionsHTML({ selected: '' });
    const options = Array.from(select.options).filter(o => o.value);
    const labels = options.map(o => o.textContent);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b)));

    const questionnaire = options.find(o => o.value === 'http://schema.org/Question');
    expect(questionnaire.textContent).toBe('Questionnaire');
    expect(questionnaire.dataset.i18n).toBe('resource-type.questionnaire.option');
    expect(questionnaire.title).toBe('A questionnaire: a set of questions for people to answer, with the answers sent to an inbox.');
  });
});

describe("useOnlineAssets", () => {
  const head = () => new DOMParser().parseFromString(`<html><head>
    <script src="http://localhost:3000/scripts/dokieli.js"></script>
    <link href="http://127.0.0.1:8080/dokieli/media/css/basic.css?v=2" rel="stylesheet" />
    <link href="http://dev.localhost/media/css/dokieli.css" rel="stylesheet" />
    <link href="https://example.org/media/css/site.css" rel="stylesheet" />
    <link href="http://localhost:3000/favicon.ico" rel="icon" />
  </head><body></body></html>`, "text/html");
  const urls = doc => [...doc.querySelectorAll("script[src], link[href]")].map(n => n.getAttribute("src") || n.getAttribute("href"));

  it("points dokieli's scripts and styles from a local server at dokie.li", () => {
    const doc = head();
    useOnlineAssets(doc, "https://alice.example/doc.html");
    expect(urls(doc)).toEqual([
      "https://dokie.li/scripts/dokieli.js",
      "https://dokie.li/media/css/basic.css?v=2",
      "https://dokie.li/media/css/dokieli.css",
      "https://example.org/media/css/site.css",
      "http://localhost:3000/favicon.ico",
    ]);
  });

  it("keeps local addresses for a document saved to a local server", () => {
    const doc = head();
    useOnlineAssets(doc, "http://localhost:3001/doc.html");
    expect(urls(doc)[0]).toBe("http://localhost:3000/scripts/dokieli.js");
  });
});

describe("getSavePayload", () => {
  const setArticle = () => {
    document.documentElement.innerHTML = `
      <head></head>
      <body><main><article><h1>Title</h1><p>Hello world</p></article></main></body>
    `;
  };

  it("serialises as HTML for an extensionless target", () => {
    setArticle();
    const payload = getSavePayload("https://pod.example/test", {});
    expect(payload.contentType).toBe("text/html");
    expect(typeof payload.data).toBe("string");
    expect(payload.data).toContain("Hello world");
  });

  it("serialises as Markdown when asMarkdown is set, independent of the extension", () => {
    setArticle();
    const payload = getSavePayload("https://pod.example/test", {}, { asMarkdown: true });
    expect(payload.contentType).toBe("text/markdown");
    expect(payload.data).toContain("Hello world");
    expect(payload.data).not.toContain("<p>");
  });

  it("still serialises as Markdown for a .md target without the flag", () => {
    setArticle();
    expect(isMarkdownTarget("https://pod.example/test.md")).toBe(true);
    const payload = getSavePayload("https://pod.example/test.md", {});
    expect(payload.contentType).toBe("text/markdown");
  });
});
