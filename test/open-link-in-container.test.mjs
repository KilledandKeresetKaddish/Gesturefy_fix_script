import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { readFile } from "node:fs/promises";

import {
  OpenLinkInContainer,
  OpenLinkInNewTab
} from "../src/core/commands.mjs";
import Command from "../src/core/models/command.mjs";
import Gesture from "../src/core/models/gesture.mjs";

const sender = {
  frameId: 0,
  tab: {
    id: 42,
    index: 5,
    pinned: false,
    windowId: 3,
    cookieStoreId: "source-identity"
  }
};

const linkData = {
  selection: { text: "" },
  link: { href: "https://example.com/target" }
};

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
  permissionsGranted = true,
  permissionError = null,
  identityError = null,
  createError = null
} = {}) {
  const calls = [];

  globalThis.browser = {
    permissions: {
      async contains (details) {
        calls.push(["permissions.contains", details]);
        if (permissionError) throw permissionError;
        return permissionsGranted;
      }
    },
    contextualIdentities: {
      async query (details) {
        calls.push(["contextualIdentities.query", details]);
        if (identityError) throw identityError;
        return identities;
      }
    },
    tabs: {
      async create (createProperties) {
        calls.push(["tabs.create", createProperties]);
        if (createError) throw createError;
        return { id: 99, ...createProperties };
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

test("OpenLinkInContainer opens a normal link in the configured identity and current window", async () => {
  const calls = installBrowser();

  const result = await OpenLinkInContainer.call(commandContext({
    cookieStoreId: "work-identity",
    position: "after",
    focus: true
  }), sender, linkData);

  assert.equal(result, true);
  assert.deepEqual(calls, [
    ["permissions.contains", {
      permissions: ["cookies"]
    }],
    ["contextualIdentities.query", {}],
    ["tabs.create", {
      url: "https://example.com/target",
      cookieStoreId: "work-identity",
      active: true,
      windowId: 3,
      openerTabId: 42,
      index: 6
    }]
  ]);
  assert.notEqual(calls[2][1].cookieStoreId, sender.tab.cookieStoreId);
});

test("OpenLinkInContainer can explicitly use the main profile", async () => {
  const calls = installBrowser({ permissionsGranted: false });

  const result = await OpenLinkInContainer.call(commandContext({
    cookieStoreId: "firefox-default",
    position: "default",
    focus: false
  }), sender, linkData);

  assert.equal(result, true);
  assert.equal(calls.some(([name]) => name === "permissions.contains"), false);
  assert.equal(calls.some(([name]) => name === "contextualIdentities.query"), false);
  assert.deepEqual(calls.find(([name]) => name === "tabs.create")[1], {
    url: "https://example.com/target",
    active: false,
    windowId: 3,
    openerTabId: 42
  });
});

for (const { position, expectedIndex } of [
  { position: "default", expectedIndex: undefined },
  { position: "before", expectedIndex: 5 },
  { position: "after", expectedIndex: 6 },
  { position: "start", expectedIndex: 0 },
  { position: "end", expectedIndex: Number.MAX_SAFE_INTEGER }
]) {
  test(`OpenLinkInContainer applies the existing ${position} tab-position rule`, async () => {
    const calls = installBrowser();

    const result = await OpenLinkInContainer.call(commandContext({
      cookieStoreId: "personal-identity",
      position,
      focus: false
    }), sender, linkData);

    assert.equal(result, true);
    const createProperties = calls.find(([name]) => name === "tabs.create")[1];
    assert.equal(createProperties.url, "https://example.com/target");
    assert.equal(createProperties.cookieStoreId, "personal-identity");
    assert.equal(createProperties.active, false);
    assert.equal(createProperties.windowId, 3);
    assert.equal(createProperties.openerTabId, 42);

    if (expectedIndex === undefined) {
      assert.equal(Object.hasOwn(createProperties, "index"), false);
    }
    else {
      assert.equal(createProperties.index, expectedIndex);
    }
  });
}

test("OpenLinkInContainer handles a pinned source tab without inheriting its identity", async () => {
  const calls = installBrowser();
  const pinnedSender = {
    ...sender,
    tab: {
      ...sender.tab,
      index: 2,
      pinned: true,
      cookieStoreId: "personal-identity"
    }
  };

  const result = await OpenLinkInContainer.call(commandContext({
    cookieStoreId: "work-identity",
    position: "before",
    focus: false
  }), pinnedSender, linkData);

  assert.equal(result, true);
  assert.deepEqual(calls.find(([name]) => name === "tabs.create")[1], {
    url: "https://example.com/target",
    cookieStoreId: "work-identity",
    active: false,
    windowId: 3,
    openerTabId: 42,
    index: 2
  });
});

for (const { label, selection, expectedUrl } of [
  {
    label: "complete selected URL",
    selection: "https://selected.example/path?q=1",
    expectedUrl: "https://selected.example/path?q=1"
  },
  {
    label: "selected domain",
    selection: " selected.example ",
    expectedUrl: "http://selected.example"
  }
]) {
  test(`OpenLinkInContainer opens a ${label} using existing URL rules`, async () => {
    const calls = installBrowser();

    const result = await OpenLinkInContainer.call(commandContext({
      cookieStoreId: "work-identity",
      position: "default",
      focus: true
    }), sender, {
      selection: { text: selection },
      link: { href: "https://ignored.example/" }
    });

    assert.equal(result, true);
    assert.equal(
      calls.find(([name]) => name === "tabs.create")[1].url,
      expectedUrl
    );
  });
}

test("OpenLinkInContainer does not create a tab for an illegal URL", async () => {
  const calls = installBrowser();

  const result = await OpenLinkInContainer.call(commandContext({
    cookieStoreId: "work-identity",
    position: "default",
    focus: false
  }), sender, {
    selection: { text: "not a URL" },
    link: { href: "javascript:alert(1)" }
  });

  assert.equal(result, undefined);
  assert.deepEqual(calls, []);
});

test("different OpenLinkInContainer gestures keep independent identities after serialization", async () => {
  const calls = installBrowser({
    identities: [
      { cookieStoreId: "personal-identity", name: "Private (renamed)" },
      { cookieStoreId: "work-identity", name: "Employment" }
    ]
  });
  const personalGesture = new Gesture({
    pattern: [0, 1],
    command: {
      name: "OpenLinkInContainer",
      settings: {
        cookieStoreId: "personal-identity",
        position: "start",
        focus: false
      }
    }
  });
  const workGesture = new Gesture({
    pattern: [2, 3],
    command: {
      name: "OpenLinkInContainer",
      settings: {
        cookieStoreId: "work-identity",
        position: "end",
        focus: true
      }
    }
  });

  const restoredPersonalGesture = new Gesture(JSON.parse(JSON.stringify(personalGesture)));
  const restoredWorkGesture = new Gesture(JSON.parse(JSON.stringify(workGesture)));

  assert.equal(await restoredPersonalGesture.getCommand().execute(sender, linkData), true);
  assert.equal(await restoredWorkGesture.getCommand().execute(sender, linkData), true);

  const createCalls = calls.filter(([name]) => name === "tabs.create");
  assert.equal(createCalls[0][1].cookieStoreId, "personal-identity");
  assert.equal(createCalls[0][1].active, false);
  assert.equal(createCalls[0][1].index, 0);
  assert.equal(createCalls[1][1].cookieStoreId, "work-identity");
  assert.equal(createCalls[1][1].active, true);
  assert.equal(createCalls[1][1].index, Number.MAX_SAFE_INTEGER);
  assert.equal(
    restoredPersonalGesture.toJSON().command.settings.cookieStoreId,
    "personal-identity"
  );
  assert.equal(
    restoredWorkGesture.toJSON().command.settings.cookieStoreId,
    "work-identity"
  );
});

test("a deleted configured identity fails explicitly and never opens a default tab", async () => {
  const calls = installBrowser({
    identities: [{ cookieStoreId: "personal-identity", name: "Personal" }]
  });

  const result = await OpenLinkInContainer.call(commandContext({
    cookieStoreId: "deleted-identity",
    position: "default",
    focus: true
  }), sender, linkData);

  assert.equal(result, false);
  assert.equal(calls.some(([name]) => name === "tabs.create"), false);
  const notification = calls.find(([name]) => name === "notifications.create")[1];
  assert.equal(
    notification.message,
    "commandErrorNotificationMessageContextualIdentityMissing"
  );
});

test("missing optional permissions fail without querying identities or creating a tab", async () => {
  const calls = installBrowser({ permissionsGranted: false });

  const result = await OpenLinkInContainer.call(commandContext({
    cookieStoreId: "work-identity",
    position: "default",
    focus: false
  }), sender, linkData);

  assert.equal(result, false);
  assert.equal(calls.some(([name]) => name === "contextualIdentities.query"), false);
  assert.equal(calls.some(([name]) => name === "tabs.create"), false);
  assert.equal(
    calls.find(([name]) => name === "notifications.create")[1].message,
    "commandErrorNotificationMessageContextualIdentityPermissions"
  );
});

test("permission, identity API, and tab creation failures do not reject command promises", async () => {
  for (const failure of ["permission API", "identity API", "tab creation"]) {
    const calls = installBrowser({
      permissionError: failure === "permission API" ? new Error("permission API failed") : null,
      identityError: failure === "identity API" ? new Error("identity API failed") : null,
      createError: failure === "tab creation" ? new Error("cookie permission revoked") : null
    });

    let result;
    await assert.doesNotReject(async () => {
      result = await OpenLinkInContainer.call(commandContext({
        cookieStoreId: "work-identity",
        position: "default",
        focus: false
      }), sender, linkData);
    });

    assert.equal(result, false);
    assert.equal(
      calls.find(([name]) => name === "notifications.create")[1].message,
      "commandErrorNotificationMessageContextualIdentityUnavailable"
    );
  }
});

test("a container failure remains terminal through nested RunMultiPurposeCommand lists", async () => {
  const calls = installBrowser({
    identities: [{ cookieStoreId: "personal-identity", name: "Personal" }]
  });
  const fallbackCommand = {
    name: "OpenLinkInNewTab",
    settings: {
      position: "default",
      focus: true,
      emptyTab: false
    }
  };
  const command = new Command({
    name: "RunMultiPurposeCommand",
    settings: {
      commands: [
        {
          name: "RunMultiPurposeCommand",
          settings: {
            commands: [
              {
                name: "OpenLinkInContainer",
                settings: {
                  cookieStoreId: "deleted-identity",
                  position: "default",
                  focus: false
                }
              },
              fallbackCommand
            ]
          }
        },
        fallbackCommand
      ]
    }
  });

  const result = await command.execute(sender, linkData);

  assert.equal(result, false);
  assert.equal(calls.some(([name]) => name === "tabs.create"), false);
});

test("OpenLinkInNewTab retains its existing behavior and does not gain a container identity", async () => {
  const calls = [];
  globalThis.browser = {
    tabs: {
      async create (createProperties) {
        calls.push(createProperties);
      }
    }
  };

  const result = await OpenLinkInNewTab.call(commandContext({
    position: "default",
    focus: false,
    emptyTab: false
  }), sender, linkData);

  assert.equal(result, true);
  assert.deepEqual(calls, [{
    url: "https://example.com/target",
    active: false,
    index: null,
    openerTabId: 42
  }]);
  assert.equal(Object.hasOwn(calls[0], "cookieStoreId"), false);
  assert.equal(Object.hasOwn(calls[0], "windowId"), false);
});

test("OpenLinkInContainer registration, settings, locales, and permissions are complete", async () => {
  const [commands, manifest, english, simplifiedChinese, templates, commandSelect, commandMultiSelect, dataManagement] = await Promise.all([
    readFile(new URL("../src/resources/json/commands.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../src/manifest.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../src/_locales/en/messages.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../src/_locales/zh_CN/messages.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../src/views/options/fragments/command-setting-templates.inc", import.meta.url), "utf8"),
    readFile(new URL("../src/views/options/components/command-select/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/views/options/components/command-multi-select/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/views/options/data-management.mjs", import.meta.url), "utf8")
  ]);

  assert.deepEqual(
    commands.find(({ command }) => command === "OpenLinkInContainer"),
    {
      command: "OpenLinkInContainer",
      settings: {
        cookieStoreId: "",
        position: "default",
        focus: false
      },
      permissions: ["cookies"],
      group: "link"
    }
  );
  assert.deepEqual(
    commands.find(({ command }) => command === "OpenLinkInNewTab"),
    {
      command: "OpenLinkInNewTab",
      settings: {
        position: "default",
        focus: false,
        emptyTab: false
      },
      group: "link"
    }
  );
  assert.deepEqual(
    commands.find(({ command }) => command === "OpenLink"),
    { command: "OpenLink", group: "link" }
  );
  assert.equal(manifest.manifest_version, 2);
  assert.equal(manifest.permissions.includes("contextualIdentities"), true);
  assert.equal(manifest.permissions.includes("cookies"), false);
  assert.equal(manifest.optional_permissions.includes("contextualIdentities"), false);
  assert.equal(manifest.optional_permissions.includes("cookies"), true);

  assert.match(templates, /<template data-commands="[^"]*OpenLinkInContainer[^"]*">[\s\S]*?name="cookieStoreId"[\s\S]*?data-contextual-identities[\s\S]*?required/);
  assert.match(templates, /data-commands="[^"]*OpenLinkInContainer[^"]*"[\s\S]*?name="position"/);
  assert.match(templates, /data-commands="[^"]*OpenLinkInContainer[^"]*"[\s\S]*?name="focus"/);
  assert.match(commandSelect, /initializeContextualIdentitySelects\(settingsForm/);
  assert.match(commandSelect, /saveButton\.disabled = !/);
  assert.match(commandSelect, /isContextualIdentityCommand\(commandItem\.command\)/);
  assert.match(commandMultiSelect, /initializeContextualIdentitySelects\(\s*settingsPanel/);
  assert.match(commandMultiSelect, /get settingsValid \(\)/);
  assert.match(dataManagement, /command\.settings\?\.commands/);
  assert.match(dataManagement, /command\.name === "OpenOrFocusUrl"/);
  assert.match(dataManagement, /"OpenLinkInContainer", "OpenCustomURLInContainer"/);

  for (const locale of [english, simplifiedChinese]) {
    for (const key of [
      "commandLabelOpenLinkInContainer",
      "commandDescriptionOpenLinkInContainer",
      "commandSettingLabelContextualIdentity",
      "commandSettingDescriptionContextualIdentity",
      "commandSettingOptionContextualIdentitySelect",
      "commandSettingOptionDefaultContextualIdentity",
      "commandSettingOptionContextualIdentityUnavailable",
      "commandSettingStatusContextualIdentityLoading",
      "commandSettingStatusContextualIdentityPermissionRequired",
      "commandSettingStatusContextualIdentityApiUnavailable",
      "commandSettingStatusContextualIdentityLoadFailed",
      "commandSettingStatusContextualIdentityEmpty",
      "commandSettingStatusContextualIdentityMissing",
      "commandErrorNotificationMessageContextualIdentityMissing",
      "commandErrorNotificationMessageContextualIdentityPermissions",
      "commandErrorNotificationMessageContextualIdentityUnavailable",
      "permissionLabelCookies"
    ]) {
      assert.equal(typeof locale[key]?.message, "string", `${key} must be localized`);
      assert.notEqual(locale[key].message, "");
    }
  }
});
