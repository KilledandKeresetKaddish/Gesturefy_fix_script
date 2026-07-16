import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { OpenOrFocusUrl } from "../src/core/commands.mjs";

const sender = {
  frameId: 0,
  tab: {
    id: 42,
    index: 5,
    windowId: 3,
    cookieStoreId: "source-identity"
  }
};
const data = {};

function commandContext (settings) {
  return {
    getSetting (name) {
      return settings[name];
    }
  };
}

function installBrowser ({
  identities = [
    { cookieStoreId: "personal-identity", name: "Personal" },
    { cookieStoreId: "work-identity", name: "Work" }
  ],
  matchingTabs = []
} = {}) {
  const calls = [];

  globalThis.browser = {
    permissions: {
      async contains (details) {
        calls.push(["permissions.contains", details]);
        return true;
      }
    },
    contextualIdentities: {
      async query (details) {
        calls.push(["contextualIdentities.query", details]);
        return identities;
      }
    },
    tabs: {
      async query (queryInfo) {
        calls.push(["tabs.query", queryInfo]);
        return matchingTabs;
      },
      async update (tabId, updateProperties) {
        calls.push(["tabs.update", tabId, updateProperties]);
      },
      async create (createProperties) {
        calls.push(["tabs.create", createProperties]);
      }
    },
    windows: {
      async update (windowId, updateInfo) {
        calls.push(["windows.update", windowId, updateInfo]);
      }
    },
    i18n: {
      getMessage (name, substitutions) {
        return substitutions ? `${name}: ${substitutions}` : name;
      }
    },
    notifications: {
      create (options) {
        calls.push(["notifications.create", options]);
        return Promise.resolve("notification-id");
      }
    }
  };

  return calls;
}

afterEach(() => {
  delete globalThis.browser;
});

test("OpenOrFocusUrl restricts URL matching to the selected identity", async () => {
  const calls = installBrowser();

  const result = await OpenOrFocusUrl.call(commandContext({
    targetUrl: "https://mail.example/work",
    matchPattern: "*://mail.example/*",
    cookieStoreId: "work-identity",
    matchContainer: true,
    index: 4,
    focusWindow: true
  }), sender, data);

  assert.equal(result, true);
  assert.deepEqual(calls, [
    ["permissions.contains", { permissions: ["cookies"] }],
    ["contextualIdentities.query", {}],
    ["tabs.query", {
      url: "*://mail.example/*",
      cookieStoreId: "work-identity"
    }],
    ["tabs.create", {
      url: "https://mail.example/work",
      active: true,
      index: 4,
      cookieStoreId: "work-identity",
      windowId: 3
    }]
  ]);
});

test("OpenOrFocusUrl focuses a matching tab only from the selected identity", async () => {
  const calls = installBrowser({
    matchingTabs: [{
      id: 91,
      windowId: 12,
      cookieStoreId: "work-identity"
    }]
  });

  const result = await OpenOrFocusUrl.call(commandContext({
    targetUrl: "https://mail.example/work",
    matchPattern: "*://mail.example/*",
    cookieStoreId: "work-identity",
    matchContainer: true,
    index: 0,
    focusWindow: true
  }), sender, data);

  assert.equal(result, true);
  assert.deepEqual(calls, [
    ["permissions.contains", { permissions: ["cookies"] }],
    ["contextualIdentities.query", {}],
    ["tabs.query", {
      url: "*://mail.example/*",
      cookieStoreId: "work-identity"
    }],
    ["tabs.update", 91, { active: true }],
    ["windows.update", 12, { focused: true }]
  ]);
});

test("OpenOrFocusUrl can search all identities but still create in the selected identity", async () => {
  const calls = installBrowser();

  const result = await OpenOrFocusUrl.call(commandContext({
    targetUrl: "https://calendar.example/work",
    matchPattern: "*://calendar.example/*",
    cookieStoreId: "work-identity",
    matchContainer: false,
    index: "",
    focusWindow: false
  }), sender, data);

  assert.equal(result, true);
  assert.deepEqual(calls, [
    ["tabs.query", { url: "*://calendar.example/*" }],
    ["permissions.contains", { permissions: ["cookies"] }],
    ["contextualIdentities.query", {}],
    ["tabs.create", {
      url: "https://calendar.example/work",
      active: true,
      cookieStoreId: "work-identity",
      windowId: 3
    }]
  ]);
});

test("unrestricted matching can focus an existing tab without target-identity access", async () => {
  const calls = installBrowser({
    matchingTabs: [{ id: 77, windowId: 8, cookieStoreId: "personal-identity" }]
  });

  const result = await OpenOrFocusUrl.call(commandContext({
    targetUrl: "https://calendar.example/work",
    matchPattern: "*://calendar.example/*",
    cookieStoreId: "deleted-identity",
    matchContainer: false,
    index: 0,
    focusWindow: false
  }), sender, data);

  assert.equal(result, true);
  assert.deepEqual(calls, [
    ["tabs.query", { url: "*://calendar.example/*" }],
    ["tabs.update", 77, { active: true }]
  ]);
});

test("unrestricted main-profile settings need no cookie-store permission on a miss", async () => {
  const calls = installBrowser();
  delete globalThis.browser.permissions;

  const result = await OpenOrFocusUrl.call(commandContext({
    targetUrl: "https://legacy.example/",
    matchPattern: "*://legacy.example/*",
    cookieStoreId: "firefox-default",
    matchContainer: false,
    index: 0,
    focusWindow: true
  }), sender, data);

  assert.equal(result, true);
  assert.deepEqual(calls, [
    ["tabs.query", { url: "*://legacy.example/*" }],
    ["tabs.create", {
      url: "https://legacy.example/",
      active: true,
      index: 0
    }]
  ]);
});

test("OpenOrFocusUrl can match and create in the main profile", async () => {
  const calls = installBrowser();

  const result = await OpenOrFocusUrl.call(commandContext({
    targetUrl: "https://news.example/",
    matchPattern: "*://news.example/*",
    cookieStoreId: "firefox-default",
    matchContainer: true,
    index: 0,
    focusWindow: true
  }), sender, data);

  assert.equal(result, true);
  assert.equal(calls.some(([name]) => name === "contextualIdentities.query"), false);
  assert.deepEqual(calls, [
    ["permissions.contains", { permissions: ["cookies"] }],
    ["tabs.query", {
      url: "*://news.example/*",
      cookieStoreId: "firefox-default"
    }],
    ["tabs.create", {
      url: "https://news.example/",
      active: true,
      index: 0
    }]
  ]);
});

test("OpenOrFocusUrl fails closed when its selected identity was deleted", async () => {
  const calls = installBrowser({
    identities: [{ cookieStoreId: "personal-identity", name: "Personal" }]
  });

  const result = await OpenOrFocusUrl.call(commandContext({
    targetUrl: "https://mail.example/work",
    matchPattern: "*://mail.example/*",
    cookieStoreId: "deleted-identity",
    matchContainer: true,
    index: 0,
    focusWindow: true
  }), sender, data);

  assert.equal(result, false);
  assert.equal(calls.some(([name]) => name === "tabs.query"), false);
  assert.equal(calls.some(([name]) => name === "tabs.create"), false);
  assert.equal(
    calls.find(([name]) => name === "notifications.create")[1].message,
    "commandErrorNotificationMessageContextualIdentityMissing"
  );
});
