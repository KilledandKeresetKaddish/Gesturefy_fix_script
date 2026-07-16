import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { readFile } from "node:fs/promises";

import { OpenCustomURLInContainer } from "../src/core/commands.mjs";
import Command from "../src/core/models/command.mjs";
import Gesture from "../src/core/models/gesture.mjs";
import { isContextualIdentityCommand } from "../src/views/options/components/contextual-identity-select.mjs";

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
  ]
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
      async create (createProperties) {
        calls.push(["tabs.create", createProperties]);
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
      },
      onClicked: {
        addListener () {},
        removeListener () {}
      }
    }
  };

  return calls;
}

afterEach(() => {
  delete globalThis.browser;
});

test("OpenCustomURLInContainer binds a configured URL to a configured identity", async () => {
  const calls = installBrowser();

  const result = await OpenCustomURLInContainer.call(commandContext({
    url: "https://intranet.example/work",
    cookieStoreId: "work-identity",
    position: "before",
    focus: true
  }), sender, data);

  assert.equal(result, true);
  assert.deepEqual(calls, [
    ["permissions.contains", { permissions: ["cookies"] }],
    ["contextualIdentities.query", {}],
    ["tabs.create", {
      url: "https://intranet.example/work",
      cookieStoreId: "work-identity",
      active: true,
      windowId: 3,
      openerTabId: 42,
      index: 5
    }]
  ]);
  assert.notEqual(calls[2][1].cookieStoreId, sender.tab.cookieStoreId);
});

test("OpenCustomURLInContainer omits the index for default position and can open in background", async () => {
  const calls = installBrowser();

  const result = await OpenCustomURLInContainer.call(commandContext({
    url: "https://bank.example/",
    cookieStoreId: "personal-identity",
    position: "default",
    focus: false
  }), sender, data);

  assert.equal(result, true);
  const createProperties = calls.find(([name]) => name === "tabs.create")[1];
  assert.deepEqual(createProperties, {
    url: "https://bank.example/",
    cookieStoreId: "personal-identity",
    active: false,
    windowId: 3,
    openerTabId: 42
  });
  assert.equal(Object.hasOwn(createProperties, "index"), false);
});

test("different fixed-URL gestures preserve independent URL and identity pairs", async () => {
  const calls = installBrowser();
  const personalGesture = new Gesture({
    pattern: [0, 1],
    command: {
      name: "OpenCustomURLInContainer",
      settings: {
        url: "https://mail.example/personal",
        cookieStoreId: "personal-identity",
        position: "start",
        focus: false
      }
    }
  });
  const workGesture = new Gesture({
    pattern: [2, 3],
    command: {
      name: "OpenCustomURLInContainer",
      settings: {
        url: "https://mail.example/work",
        cookieStoreId: "work-identity",
        position: "end",
        focus: true
      }
    }
  });
  const restoredGestures = [personalGesture, workGesture].map((gesture) => {
    return new Gesture(JSON.parse(JSON.stringify(gesture)));
  });

  for (const gesture of restoredGestures) {
    assert.equal(await gesture.getCommand().execute(sender, data), true);
  }

  const createCalls = calls.filter(([name]) => name === "tabs.create");
  assert.deepEqual(createCalls.map(([, properties]) => ({
    url: properties.url,
    cookieStoreId: properties.cookieStoreId,
    active: properties.active,
    index: properties.index,
    windowId: properties.windowId
  })), [
    {
      url: "https://mail.example/personal",
      cookieStoreId: "personal-identity",
      active: false,
      index: 0,
      windowId: 3
    },
    {
      url: "https://mail.example/work",
      cookieStoreId: "work-identity",
      active: true,
      index: Number.MAX_SAFE_INTEGER,
      windowId: 3
    }
  ]);
});

test("an illegal configured URL never creates a tab", async () => {
  const calls = installBrowser();

  const result = await OpenCustomURLInContainer.call(commandContext({
    url: "not a URL",
    cookieStoreId: "work-identity",
    position: "default",
    focus: true
  }), sender, data);

  assert.equal(result, false);
  assert.equal(calls.some(([name]) => name === "permissions.contains"), false);
  assert.equal(calls.some(([name]) => name === "contextualIdentities.query"), false);
  assert.equal(calls.some(([name]) => name === "tabs.create"), false);
  assert.equal(
    calls.find(([name]) => name === "notifications.create")[1].message,
    "commandErrorNotificationMessageIllegalURL"
  );
});

test("a missing identity for a fixed URL is terminal and cannot fall back to a normal tab", async () => {
  const calls = installBrowser({
    identities: [{ cookieStoreId: "personal-identity", name: "Personal" }]
  });
  const command = new Command({
    name: "RunMultiPurposeCommand",
    settings: {
      commands: [
        {
          name: "OpenCustomURLInContainer",
          settings: {
            url: "https://work.example/",
            cookieStoreId: "deleted-identity",
            position: "default",
            focus: true
          }
        },
        {
          name: "OpenCustomURLInNewTab",
          settings: {
            url: "https://work.example/",
            position: "default",
            focus: true
          }
        }
      ]
    }
  });

  const result = await command.execute(sender, data);

  assert.equal(result, false);
  assert.equal(calls.some(([name]) => name === "tabs.create"), false);
  assert.equal(
    calls.find(([name]) => name === "notifications.create")[1].message,
    "commandErrorNotificationMessageContextualIdentityMissing"
  );
});

test("OpenCustomURLInContainer registration and bilingual settings are complete", async () => {
  const [commands, english, simplifiedChinese, templates, commandSelect, commandMultiSelect] = await Promise.all([
    readFile(new URL("../src/resources/json/commands.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../src/_locales/en/messages.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../src/_locales/zh_CN/messages.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../src/views/options/fragments/command-setting-templates.inc", import.meta.url), "utf8"),
    readFile(new URL("../src/views/options/components/command-select/main.mjs", import.meta.url), "utf8"),
    readFile(new URL("../src/views/options/components/command-multi-select/main.mjs", import.meta.url), "utf8")
  ]);

  assert.deepEqual(
    commands.find(({ command }) => command === "OpenCustomURLInContainer"),
    {
      command: "OpenCustomURLInContainer",
      settings: {
        url: "",
        cookieStoreId: "",
        position: "default",
        focus: true
      },
      permissions: ["cookies"],
      group: "open"
    }
  );
  assert.deepEqual(
    commands.find(({ command }) => command === "OpenCustomURLInNewTab"),
    {
      command: "OpenCustomURLInNewTab",
      settings: {
        url: "",
        position: "default",
        focus: true
      },
      group: "open"
    }
  );
  assert.equal(isContextualIdentityCommand("OpenLinkInContainer"), true);
  assert.equal(isContextualIdentityCommand("OpenCustomURLInContainer"), true);
  assert.equal(isContextualIdentityCommand("OpenOrFocusUrl"), true);
  assert.equal(isContextualIdentityCommand("OpenCustomURLInNewTab"), false);

  const settingNames = [...templates.matchAll(
    /<template data-commands="([^"]*)">([\s\S]*?)<\/template>/g
  )].filter(([, commandNames]) => {
    return commandNames.split(" ").includes("OpenCustomURLInContainer");
  }).map(([, , template]) => template.match(/\bname="([^"]+)"/)?.[1]);
  assert.deepEqual(settingNames, ["url", "cookieStoreId", "position", "focus"]);
  assert.match(commandSelect, /settingsForm\.checkValidity\(\)/);
  assert.match(commandMultiSelect, /element\.checkValidity\(\)/);

  for (const locale of [english, simplifiedChinese]) {
    assert.equal(typeof locale.commandLabelOpenCustomURLInContainer?.message, "string");
    assert.equal(typeof locale.commandDescriptionOpenCustomURLInContainer?.message, "string");
  }
});
