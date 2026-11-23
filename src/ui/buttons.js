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

import { accessModeAllowed, accessModePossiblyAllowed } from "../access.js";
import { updateEditButtons } from './editAccess.js';
import { warnIfNoInbox } from './inboxNotice.js';
import { watchAccessRequests } from './accessRequests.js';
import { Icon} from "./icons.js";
import Config from "../config.js";
import { isLocalhost } from "../uri.js";
import { i18n } from "../i18n.js";

const ns = Config.ns;

const DEV_ORIGIN = process.env.DEV_ORIGIN;

// function getButtonTextContent(key, buttonTextContent) {
//   const textContentTranslation = i18n.t(key);
//   const textContentStr = textContentTranslation.includes(key) ? buttonTextContent : textContentTranslation;
//   return textContentStr;
// }

export function getDocsBaseURL() {
  if (Config.WebExtensionEnabled) return Config.WebExtension.runtime.getURL('docs.html');

  const language = Config.User.UI.Language?.split('-')[0];
  const docsLanguage = (Config.DocsTranslations.includes(language) && language !== 'en') ? language : null;

  // Locally the docs sit next to dokieli's own files, not next to the page being viewed
  if (isLocalhost(window.location.href)) {
    const path = docsLanguage ? `${docsLanguage}/docs.html` : 'docs.html';
    try {
      return new URL(`../${path}`, __webpack_public_path__).href;
    }
    catch {
      return new URL(path, document.baseURI).href;
    }
  }

  let origin = window.location.origin === DEV_ORIGIN ? DEV_ORIGIN : 'https://dokie.li';
  return docsLanguage ? `${origin}/${docsLanguage}/docs` : `${origin}/docs`;
}

export function initButtons() {
  const docsBaseURL = getDocsBaseURL();

  Config.Button = {
    Close: getButtonHTML({ key: "close.button", button: "close", buttonClass: "close", iconSize: "fa-2x" }),
    Clipboard: getButtonHTML({ key: "clipboard.button", button: "clipboard", buttonClass: "do copy-to-clipboard" }),
    Annotations: {
      Delete: getButtonHTML({ key: "annotations.delete.button", button: "delete", buttonClass: "delete" }),
    },
    Notifications: {
      More: getButtonHTML({ key: "panel.notifications.more.button", button: "more", buttonClass: "more" }),
    },
    Info: {
      AnnotationService: getButtonHTML({ key: "info.annotation-service.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-set-annotation` }),
      Delete: getButtonHTML({ key: "info.delete.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-delete` }),
      Derivation: getButtonHTML({ key: "info.derivation.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-derivation-data` }),
      Dokielize: getButtonHTML({ key: "info.dokielize.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-dokielize` }),
      EmbedData: getButtonHTML({ key: "info.embed-data.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-embed-data` }),
      Encrypt: getButtonHTML({ key: "info.encrypt.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-document-encryption` }),
      Keys: getButtonHTML({ key: "info.keys.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-keys` }),
      Inbox: getButtonHTML({ key: "info.inbox.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-set-inbox` }),
      GraphView: getButtonHTML({ key: "info.graph.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-graph-view` }),
      OhYeah: getButtonHTML({ key: "info.ohyeah.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-oh-yeah` }),
      OhYeahClaimCheck: getButtonHTML({ key: "info.ohyeah-claim-check.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-oh-yeah-claim-check` }),
      OhYeahFallacyCheck: getButtonHTML({ key: "info.ohyeah-fallacy-check.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-oh-yeah-fallacy-check` }),
      OhYeahNames: getButtonHTML({ key: "info.ohyeah-names.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-oh-yeah-names` }),
      OhYeahRules: getButtonHTML({ key: "info.ohyeah-rules.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-oh-yeah-explanation-rules` }),
      OhYeahService: getButtonHTML({ key: "info.ohyeah-service.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-oh-yeah-own-service` }),
      OhYeahSources: getButtonHTML({ key: "info.ohyeah-sources.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-oh-yeah-sources` }),
      GenerateFeeds: getButtonHTML({ key: "info.feed.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-generate-feed` }),
      MessageLog: getButtonHTML({ key: "info.messages.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-message-log` }),
      NewDocument: getButtonHTML({ key: "info.new-document.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-new` }),
      OriginConsent: getButtonHTML({ key: "info.origin-consent.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#third-party-services` }),
      Notifications: getButtonHTML({ key: "info.notifications.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-notifications` }),
      Open: getButtonHTML({ key: "info.open.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-open` }),
      Reply: getButtonHTML({ key: "info.reply.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-reply` }),
      ReviewChanges: getButtonHTML({ key: "info.review-changes.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-review-changes` }),
      RobustLinks: getButtonHTML({ key: "info.robustify-links.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-robustify-links` }),
      SaveAs: getButtonHTML({ key: "info.save-as.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-save-as` }),
      SearchSources: getButtonHTML({ key: "info.search-sources.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-data-sources` }),
      Share: getButtonHTML({ key: "info.share.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-share` }),
      Sign: getButtonHTML({ key: "info.sign.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-keys` }),
      SignIn: getButtonHTML({ key: "info.signin.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-sign-in` }),
      Source: getButtonHTML({ key: "info.source.button", button: "info", buttonClass: "info", buttonType: "button", buttonRel: "rel:help", buttonResource: `${docsBaseURL}#feature-source` }),
      WebId: `<button class="info" data-i18n="dialog.signin.about.button" rel="rel:help" resource="${docsBaseURL}#feature-webid" title="${i18n.t('dialog.signin.about.button.title')}" type="button">${Icon['.fas.fa-circle-info']}<span data-i18n="dialog.signin.about.button.span">${i18n.t('dialog.signin.about.button.span.textContent')}</span></button>`
    },
    SignIn: getButtonHTML({ key: "menu.signin.button", button: "signin", buttonClass: "signin-user" }),
    Menu: {
      CloseMenu: getButtonHTML({ key: "menu.close.button", button: "minus", buttonClass: "hide do-menu" }),
      Delete: getButtonHTML({ key: "menu.delete.button", button: "delete", buttonClass: "resource-delete", iconSize: "fa-2x", buttonDisabled: true }),
      DocumentInfo: getButtonHTML({ key: "menu.document-info.button", button: "document-info", buttonClass: "document-info", buttonDisabled: true }),
      EditEnable: getButtonHTML({ key: "menu.edit-enable.button", button: "cursor", buttonClass: "editor-enable" }),
      EditDisable: getButtonHTML({ key: "menu.edit-disable.button", button: "cursor", buttonClass: "editor-disable" }),
      EncryptEnable: getButtonHTML({ key: "menu.encrypt-enable.button", button: "lock-open", buttonClass: "encrypt-enable", buttonPressed: false, buttonDisabled: true }),
      EncryptDisable: getButtonHTML({ key: "menu.encrypt-disable.button", button: "lock", buttonClass: "encrypt-disable", buttonPressed: true }),
      EditHistory: getButtonHTML({ key: "menu.edit-history.button", button: "edit-history", buttonClass: "edit-history", buttonDisabled: true }),
      EditName: getButtonHTML({ key: "menu.edit-name.button", button: "edit-name", buttonClass: "edit-user-name" }),
      // A link, as it leaves the document for the app
      Dashboard: `<a class="app-dashboard" data-i18n="menu.dashboard.a" href="${Config.App.Homepage}" title="${i18n.t('menu.dashboard.a.title')}">${Icon['.fas.fa-house'].replace('<svg ', '<svg aria-hidden="true" ')} <span>${i18n.t('menu.dashboard.a.textContent')}</span></a>`,
      EmbedData: getButtonHTML({ key: "menu.embed-data.button", button: "data-meta", buttonClass: "embed-data-meta" }),
      Export: getButtonHTML({ key: "menu.export.button", button: "export", buttonClass: "export-as-html" }),
      Markdown: getButtonHTML({ key: "menu.markdown.button", button: "markdown", buttonClass: "resource-markdown" }),
      GenerateFeed: getButtonHTML({ key: "menu.feed.button", button: "feed", buttonClass: "generate-feed" }),
      Immutable: getButtonHTML({ key: "menu.immutable.button", button: "immutable", buttonClass: "create-immutable", buttonDisabled: true }),
      InternetArchive: getButtonHTML({ key: "menu.archive.button", button: "archive", buttonClass: "snapshot-internet-archive" }),
      New: getButtonHTML({ key: "menu.new.button", button: "new", buttonClass: "resource-new" }),
      Notifications: getButtonHTML({ key: "menu.notifications.button", button: "activities", buttonClass: "resource-notifications" }),
      OhYeah: getButtonHTML({ key: "menu.ohyeah.button", button: "ohyeah", buttonClass: "resource-ohyeah", experimental: true }),
      Open: getButtonHTML({ key: "menu.resource-open.button", button: "open", buttonClass: "resource-open" }),
      OpenMenu: getButtonHTML({ key: "menu.open.button", button: "bars", buttonClass: "show do-menu" }),
      RobustifyLinks: getButtonHTML({ key: "menu.robustify-links.button", button: "robustify-links", buttonClass: "robustify-links" }),
      Save: getButtonHTML({ key: "menu.resource-save.button", button: "save", buttonClass: "resource-save", buttonDisabled: true }),
      SaveAs: getButtonHTML({ key: "menu.save-as.button", button: "save-as", buttonClass: "resource-save-as" }),
      Permissions: getButtonHTML({ key: "menu.permissions.button", button: "permissions", buttonClass: "resource-permissions", buttonDisabled: true }),
      Share: getButtonHTML({ key: "menu.share.button", button: "share", buttonClass: "resource-share" }),
      SignIn: getButtonHTML({ key: "menu.signin.button", button: "signin", buttonClass: "signin-user" }),
      SignOut: getButtonHTML({ key: "menu.signout.button", button: "signout", buttonClass: "signout-user" }),
      Source: getButtonHTML({ key: "menu.source.button", button: "source", buttonClass: "resource-source" }),
      Memento: getButtonHTML({ key: "menu.memento.button", button: "memento", buttonClass: "resource-memento", buttonDisabled: true }),
      MessageLog: getButtonHTML({ key: "menu.messages.button", button: "messages", buttonClass: "message-log" }),
      Print: getButtonHTML({ key: "menu.print.button", button: "print", buttonClass: "resource-print" }),
      Reply: getButtonHTML({ key: "menu.reply.button", button: "in-reply-to", buttonClass: "resource-reply" }),
      Version: getButtonHTML({ key: "menu.version.button", button: "version", buttonClass: "create-version", buttonDisabled: true }),
    }
  }
}

export function getExperimentalBadgeHTML() {
  return `<abbr class="do-experimental" data-i18n="experimental.badge" title="${i18n.t('experimental.badge.title')}">${i18n.t('experimental.badge.textContent')}</abbr>`;
}

//Given a button action, generates an HTML string for the button including an icon and text.
export function getButtonHTML({
  button,
  key,
  buttonClass,
  buttonDisabled,
  buttonPressed,
  buttonRel,
  buttonResource,
  buttonType,
  experimental,
  iconSize
  }) {

  if (!button) {
    throw new Error('`button` identifier is required.');
  }

  key = key || `button.${button}`;

  // const titleContent = buttonTitle || buttonIcons[button]?.title || button;
  const titleContent = i18n.t(`${key}.title`) === `${key}.title` ? button : i18n.t(`${key}.title`);
  const title = ` title="${titleContent}"`;
  // const textContent = buttonTextContent || buttonIcons[button]?.textContent;
  let textContent = i18n.t(`${key}.textContent`) === `${key}.textContent` ? null : i18n.t(`${key}.textContent`);
  //Override textContent, useful for non-translations
  textContent = buttonIcons[button].textContent ? buttonIcons[button].textContent : textContent;
  // const label = buttonLabel || titleContent;
  const label = i18n.t(`${key}.aria-label`) === `${key}.aria-label` ? null : i18n.t(`${key}.aria-label`);
  const ariaLabel = (label && !textContent) ? ` aria-label="${label}"` : '';

  const className = buttonClass ? ` class="${buttonClass}"` : '';
  const disabled = buttonDisabled ? ` disabled=""` : '';
  const pressed = (buttonPressed !== undefined) ? ` aria-pressed="${buttonPressed}"` : '';
  let icon = buttonIcons[button]?.icon;
  let buttonDir = buttonIcons[button]?.dir;
  const rel = buttonRel ? ` rel="${buttonRel}"` : '';
  const resource = buttonResource ? ` resource="${buttonResource}"` : '';
  const type = buttonType ? ` type="${buttonType}"` : '';
  const dataI18n = key ? ` data-i18n="${key}"` : '';

  if (icon) {
    let parser = new DOMParser();
    let doc = parser.parseFromString(icon, 'image/svg+xml');
    let svgElement = doc.querySelector('svg');
    svgElement.setAttribute('aria-hidden', 'true');
    if (iconSize) {
      svgElement.classList.add(iconSize);
    }
    icon = new XMLSerializer().serializeToString(svgElement);
  }

  const buttonContent = (!icon && !textContent) ? button : `${icon ? icon : ''}${textContent ? ` <span>${textContent}</span>` : ''}`;

  buttonDir = buttonDir ? ` dir="${buttonDir}"` : '';

  const badge = experimental ? getExperimentalBadgeHTML() : '';

  return `<button${ariaLabel}${dataI18n}${className}${disabled}${pressed}${rel}${resource}${title}${type}${buttonDir}>${buttonContent}${badge}</button>`;
}


export const buttonIcons = {
  p: {
    icon: Icon['.fas.fa-paragraph']
  },
  em: {
    icon: Icon['.fas.fa-italic']
  },
  strong: {
    icon: Icon['.fas.fa-bold']
  },
  'align-left': {
    icon: Icon['.fas.fa-align-left']
  },
  'align-center': {
    icon: Icon['.fas.fa-align-center']
  },
  'align-right': {
    icon: Icon['.fas.fa-align-right']
  },
  ol: {
    icon: Icon['.fas.fa-link-ol']
  },
  ul: {
    icon: Icon['.fas.fa-link-ul']
  },
  ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].reduce((acc, heading) => {
    acc[heading] = {
      title: `heading level ${heading[1]}`,
      icon: `${Icon['.fas.fa-header']}`,
      textContent: heading[1],
      dir: "ltr"
    };
    return acc;
  }, {}),
  a: {
    icon: Icon['.fas.fa-link']
  },
  citation: {
    icon: Icon['.fas.fa-hashtag']
  },
  //TODO: Change annotate or note's icon
  comment: {
    icon: Icon['.fas.fa-comment']
  },
  note: {
    icon: Icon['.fas.fa-sticky-note']
  },
  requirement: {
    icon: Icon['.fas.fa-microchip']
  },
  semantics: {
    icon: Icon['.fas.fa-rocket']
  },
  sparkline: {
    icon: Icon['.fas.fa-chart-line']
  },
  img: {
    icon: Icon['.fas.fa-image']
  },
  pre: {
    icon: Icon['.fas.fa-terminal']
  },
  code: {
    icon: Icon['.fas.fa-code']
  },
  blockquote: {
    icon: Icon['.fas.fa-angle-right']
  },
  q: {
    icon: Icon['.fas.fa-quote-right']
  },
  math: {
    icon: Icon['.fas.fa-calculator']
  },

  highlight: {
    icon: Icon['.fas.fa-anchor']
  },
  bookmark: {
    icon: Icon['.fas.fa-bookmark']
  },
  share: {
    icon: Icon['.fas.fa-bullhorn']
  },
  permissions: {
    icon: Icon['.fas.fa-user-lock']
  },
  approve: {
    icon: Icon['.fas.fa-thumbs-up']
  },
  disapprove: {
    icon: Icon['.fas.fa-thumbs-down']
  },
  specificity: {
    icon: Icon['.fas.fa-crosshairs']
  },
  ohyeah: {
    icon: Icon['.fas.fa-scale']
  },
  graph: {
    icon: Icon['.fas.fa-circle-nodes']
  },
  'request-assessment': {
    icon: Icon['.fas.fa-bell-concierge']
  },
  whois: {
    icon: Icon['.fas.fa-globe']
  },
  close: {
    icon: Icon['.fas.fa-times']
  },
  submit: {
    icon: Icon['.fas.fa-check']
  },
  cancel: {
    icon: Icon['.fas.fa-times']
  },
  delete: {
    icon: Icon['.fas.fa-trash-alt']
  },
  toggle: {
    icon: Icon['.fas.fa-angle-right']
  },
  more: {
    icon: Icon['.fas.fa-rotate']
  },
  cursor: {
    icon: Icon['.fas.fa-i-cursor']
  }, 
  signout: {
    icon: Icon['.far.fa-spock-hand']
  },
  signin: {
    icon: Icon['.fas.fa-user-astronaut']
  },
  license: {
    icon: Icon['.fas.fa-certificate']
  },
  lang: {
    icon: Icon['.fas.fa-language']
  },
  language: {
    icon: Icon['.fas.fa-language']
  },
  'resource-type': {
    icon: Icon['.fas.fa-shape']
  },
  inbox: {
    icon: Icon['.fas.fa-inbox']
  },
  'in-reply-to': {
    icon: Icon['.fas.fa-reply']
  },
  'publication-status': {
    icon: Icon['.fas.fa-timeline']
  },
  activities: {
    icon: Icon['.fas.fa-bolt']
  },
  new: {
    icon: Icon['.far.fa-lightbulb']
  },
  'new-slideshow': {
    icon: Icon['.fas.fa-slideshow']
  },
  open: {
    icon: Icon['.fas.fa-coffee']
  },
  save: {
    icon: Icon['.fas.fa-life-ring']
  },
  'save-as': {
    icon: Icon['.far.fa-paper-plane']
  },
  messages: {
    icon: Icon['.fas.fa-scroll']
  },
  print: {
    icon: Icon[".fas.fa-print"] 
  },
  'data-meta': {
    icon: Icon [".fas.fa-table"]
  },
  table: {
    icon: Icon [".fas.fa-table"]
  },
  toc: {
    icon: Icon [".fas.fa-list-check"]
  },
  question: {
    icon: Icon[".fas.fa-list-check"]
  },
  'questionnaire-inbox': {
    icon: Icon[".far.fa-paper-plane"]
  },
  source: {
    icon: Icon[".fas.fa-code"]
  },
  markdown: {
    icon: Icon[".fab.fa-markdown"]
  },
  memento: {
    icon: Icon[".far.fa-clock"] 
  },
  version: {
    icon: Icon[".fas.fa-code-branch"]
  },
  immutable: {
    icon: Icon[".far.fa-snowflake"] 
  },
  'robustify-links': {
    icon: Icon[".fas.fa-link"]
  },
  archive: {
    icon: Icon[".fas.fa-archive"]
  },
  feed: {
    icon: Icon[".fas.fa-rss"] 
  },
  export: {
    icon: Icon[".fas.fa-external-link-alt"]
  },
  download: {
    icon: Icon[".fas.fa-download"]
  },
  upload: {
    icon: Icon[".fas.fa-upload"]
  },
  cursor: {
    icon: Icon[".fas.fa-i-cursor"]
  },
  'local-storage': {
    icon: Icon[".fas.fa-database"]
  },
  info: {
    icon: Icon[".fas.fa-circle-info"]
  },
  success: {
    icon: Icon[".fas.fa-check"]
  },
  error: {
    icon: Icon[".fas.fa-triangle-exclamation"]
  },
  warning: {
    icon: Icon[".fas.fa-circle-exclamation"]
  },
  'test-suite': {
    icon: Icon[".fas.fa-vial-circle-check"]
  },
  clipboard: {
    icon: Icon[".fas.fa-copy"]
  },
  bars: {
    icon: Icon[".fas.fa-bars"]
  },
  minus: {
    icon: Icon[".fas.fa-minus"]
  },
  'review-changes': {
    icon: Icon[".fas.fa-microscope"]
  },
  'document-info': {
    icon: Icon[".fas.fa-atom"]
  },
  'edit-name': {
    icon: Icon[".fas.fa-pencil"]
  },
  'edit-history': {
    icon: Icon[".far.fa-clock-left"]
  },
  lock: {
    icon: Icon[".fas.fa-lock"]
  },
  'lock-open': {
    icon: Icon[".fas.fa-lock-open"]
  }
}

const buttonState = {
  '#document-menu .resource-share': ({ blob }) => {
    if (blob) return false;

    return true;
  },

  '#document-menu .edit-history' : ({ blob, editorMode }) => {
    if (blob || editorMode !== 'author') return false;

    return true;
  },

  '#document-menu .editor-enable': ({ blob, editorMode }) => {
    if (blob || editorMode === 'author') return false;

    return true;
  },

  '#document-menu .resource-reply': ({ online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    return true;
  },

  '#document-menu .resource-notifications': ({ online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    return true;
  },

  // Unknown WAC-Allow means the ACL could not be read
  '#document-menu .resource-permissions': ({ online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    return accessModeAllowed(null, 'control');
  },

  '#document-menu .resource-save': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    if (!accessModePossiblyAllowed(null, 'write')) {
      return false;
    }

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.modify.value)) {
      return false;
    }

    return true;
  },

  '#document-menu .encrypt-enable': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    if (!accessModePossiblyAllowed(null, 'write')) {
      return false;
    }

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.modify.value)) {
      return false;
    }

    return true;
  },

  '#document-menu .encrypt-disable': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    if (!accessModePossiblyAllowed(null, 'write')) {
      return false;
    }

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.modify.value)) {
      return false;
    }

    return true;
  },

  '#document-menu .create-version': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    if (!accessModePossiblyAllowed(null, 'write')) {
      return false;
    }

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.reproduce.value)) {
      return false;
    }

    return true;
  },

  '#document-menu .create-immutable': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    if (!accessModePossiblyAllowed(null, 'write')) {
      return false;
    }

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.reproduce.value)) {
      return false;
    }

    return true;
  },

  '#document-menu .resource-delete': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    if (!accessModePossiblyAllowed(null, 'write')) {
      return false;
    }

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.delete.value)) {
      return false;
    }

    return true;
  },

  '#document-menu .resource-memento': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (!info['timemap']) return false;

    if (!online && !localhost) return false;

    if (!online && !isLocalhost(info['timemap'])) return false;

    return true;
  },

  '#document-menu .snapshot-internet-archive': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        (info.odrl.prohibitionActions.includes(ns.odrl.archive.value) ||
         info.odrl.prohibitionActions.includes(ns.odrl.reproduce.value))) {
      return false;
    }

    if (!online || localhost) return false;

    return true;
  },

  '#document-menu .resource-save-as': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        (info.odrl.prohibitionActions.includes(ns.odrl.derive.value) ||
         info.odrl.prohibitionActions.includes(ns.odrl.reproduce.value))) {
      return false;
    }

    if (!online && !localhost) return false;

    return true;
  },

  '#document-menu .resource-print': ({ info }) => {
    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.print.value)) {
      return false;
    }

    return true;
  },

  '#document-menu .resource-markdown': () => Config.EditorEnabled || !!document.querySelector('[data-markdown-mode]'),

  '#document-menu .export-as-html': ({ info }) => {
    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        (info.odrl.prohibitionActions.includes(ns.odrl.transform.value) ||
         info.odrl.prohibitionActions.includes(ns.odrl.reproduce.value))) {
      return false;
    }

    return true;
  },

  '#document-menu .generate-feed': ({ info, online, localhost }) => {
    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.reproduce.value)) {
      return false;
    }

    if (!online && !localhost) return false;

    return true;
  },

  '#document-menu .robustify-links': ({ info, online, editorMode, blob }) => {
    if (blob) return false;

    if (editorMode !== 'author') return false;

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.reproduce.value)) {
      return false;
    }

    if (!online) return false;

    return true;
  },

  '#document-menu .embed-data-meta': ({ info, editorMode, blob }) => {
    if (blob) return false;

    if (editorMode !== 'author') return false;

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.modify.value)) {
      return false;
    }

    return true;
  },

  '#document-menu .document-info': ({ info, editorMode }) => {
    //TODO: Consider moving on-slideshow to Config
    if(document.body.classList.contains('on-slideshow')) {
      return false;
    }

    return true;
  },

  '#review-changes .review-changes-save-local': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    if (!accessModePossiblyAllowed(null, 'write')) {
      return false;
    }

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.modify.value)) {
      return false;
    }

    return true;
  },

  '#review-changes .review-changes-submit': ({ info, online, localhost, blob }) => {
    if (blob) return false;

    if (!online && !localhost) return false;

    if (!accessModePossiblyAllowed(null, 'write')) {
      return false;
    }

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        info.odrl.prohibitionActions.includes(ns.odrl.modify.value)) {
      return false;
    }

    return true;
  },

  '#document-autosave #autosave-remote': ({ info, online, localhost, documentAction, blob }) => {
    if (blob) return false;
    
    if (documentAction == 'new') return false;

    if (!online && !localhost) return false;

    if (!accessModePossiblyAllowed(null, 'write')) {
      return false;
    }

    if (info.odrl?.prohibitionActions &&
        info.odrl.prohibitionAssignee === Config.User.IRI &&
        (info.odrl.prohibitionActions.includes(ns.odrl.derive.value) ||
         info.odrl.prohibitionActions.includes(ns.odrl.reproduce.value))) {
      return false;
    }

    return true;
  },
};


export function setMenuButtonDisabled(buttonSelector, disabled = false) {
  const button = document.querySelector(`#document-menu ${buttonSelector}`);
  if (button) button.disabled = disabled;
}

export function buttonShouldBeEnabled(selector, context) {
  const fn = buttonState[selector];

  if (!fn) return true;

  return fn(context);
}

function getButtonContext() {
  return {
    info: Config.Resource[Config.DocumentURL] || {},
    authenticated: Config['Session']?.isActive,
    online: navigator.onLine,
    localhost: isLocalhost(Config.DocumentURL),
    editorMode: Config.Editor.mode,
    documentAction: Config.DocumentAction,
    blob: Config.DocumentURL.startsWith('blob:')
  };
}

export function getButtonStates() {
  const context = getButtonContext();
  const states = {};
  Object.keys(buttonState).forEach(selector => {
    const last = selector.split(' ').pop();
    if (!last.startsWith('.')) return;
    states[last.slice(1)] = buttonShouldBeEnabled(selector, context);
  });
  return states;
}

export function updateButtons(selectors) {
  selectors = selectors || Object.keys(buttonState);

  const context = getButtonContext();

  selectors.forEach(selector => {
    const node = document.querySelector(selector);

    if (!node) {
      // console.warn(`Button with selector "${selector}" not found.`);
      return;
    }
    const buttonEnabled = buttonShouldBeEnabled(selector, context);
    // console.log(node)
    // console.log("Button state for", selector, "should be", buttonEnabled ? "enabled" : "disabled");
    node.disabled = !buttonEnabled;
  });

  updateEditButtons();
  warnIfNoInbox();
  watchAccessRequests();
}
