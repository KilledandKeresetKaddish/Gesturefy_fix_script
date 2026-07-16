import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { readFile } from "node:fs/promises";

import { ExecuteUserScript, OpenOrFocusUrl } from "../src/core/commands.mjs";
import Gesture from "../src/core/models/gesture.mjs";

const sender = {
  frameId: 7,
  tab: {
    id: 42,
    url: "https://example.com/source",
    windowId: 3
  }
};
const data = {};

let originalConsoleDebug;
let originalConsoleError;

beforeEach(() => {
  originalConsoleDebug = console.debug;
  originalConsoleError = console.error;
  console.debug = () => {};
});

afterEach(() => {
  console.debug = originalConsoleDebug;
  console.error = originalConsoleError;
  delete globalThis.browser;
});

function commandContext (settings) {
  return {
    getSetting (name) {
      return settings[name];
    }
  };
}

test("two OpenOrFocusUrl gestures keep independent URL settings on strict-CSP source pages", async () => {
  const calls = [];
  const musicSettings = {
    targetUrl: "https://music.adonais.cfd/",
    matchPattern: "*://music.adonais.cfd/*",
    index: 0,
    focusWindow: true
  };
  const docsSettings = {
    targetUrl: "https://docs.example.org/start",
    matchPattern: "*://docs.example.org/*",
    index: 4,
    focusWindow: false
  };
  const musicGesture = new Gesture({
    pattern: [0, 1],
    command: { name: "OpenOrFocusUrl", settings: musicSettings }
  });
  const docsGesture = new Gesture({
    pattern: [2, 3],
    command: { name: "OpenOrFocusUrl", settings: docsSettings }
  });

  const browserMock = {
    tabs: {
      async query (queryInfo) {
        calls.push(["tabs.query", queryInfo]);
        return [];
      },
      async create (createProperties) {
        calls.push(["tabs.create", createProperties]);
      }
    },
    windows: {
      async update (windowId, updateInfo) {
        calls.push(["windows.update", windowId, updateInfo]);
      }
    }
  };
  Object.defineProperty(browserMock, "runtime", {
    get () {
      throw new Error("OpenOrFocusUrl must not use the user-script/runtime bridge");
    }
  });
  globalThis.browser = browserMock;

  const musicResult = await musicGesture.getCommand().execute({
    ...sender,
    tab: { ...sender.tab, url: "https://github.com/" }
  }, data);
  const docsResult = await docsGesture.getCommand().execute({
    ...sender,
    tab: { ...sender.tab, url: "https://chatgpt.com/" }
  }, data);

  assert.equal(musicResult, true);
  assert.equal(docsResult, true);
  assert.deepEqual(musicGesture.toJSON().command.settings, musicSettings);
  assert.deepEqual(docsGesture.toJSON().command.settings, docsSettings);
  assert.deepEqual(calls, [
    ["tabs.query", { url: "*://music.adonais.cfd/*" }],
    ["tabs.create", {
      url: "https://music.adonais.cfd/",
      active: true,
      index: 0
    }],
    ["tabs.query", { url: "*://docs.example.org/*" }],
    ["tabs.create", {
      url: "https://docs.example.org/start",
      active: true,
      index: 4
    }]
  ]);
});

test("OpenOrFocusUrl omits index when its setting is blank", async () => {
  const calls = [];
  globalThis.browser = {
    tabs: {
      async query (queryInfo) {
        calls.push(["tabs.query", queryInfo]);
        return [];
      },
      async create (createProperties) {
        calls.push(["tabs.create", createProperties]);
      }
    },
    windows: {
      async update (windowId, updateInfo) {
        calls.push(["windows.update", windowId, updateInfo]);
      }
    }
  };

  const result = await OpenOrFocusUrl.call(commandContext({
    targetUrl: "https://player.example/",
    matchPattern: "*://player.example/*",
    index: "",
    focusWindow: true
  }), {
    ...sender,
    tab: { ...sender.tab, url: "https://chatgpt.com/" }
  }, data);

  assert.equal(result, true);
  assert.deepEqual(calls, [
    ["tabs.query", { url: "*://player.example/*" }],
    ["tabs.create", {
      url: "https://player.example/",
      active: true
    }]
  ]);
  assert.equal(Object.hasOwn(calls[1][1], "index"), false);
});

test("OpenOrFocusUrl applies index and focusWindow defaults when older settings omit them", async () => {
  const calls = [];
  let queryCount = 0;
  globalThis.browser = {
    tabs: {
      async query (queryInfo) {
        calls.push(["tabs.query", queryInfo]);
        queryCount += 1;
        return queryCount === 1 ? [] : [{ id: 91, windowId: 12 }];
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
    }
  };
  const settings = {
    targetUrl: "https://music.adonais.cfd/",
    matchPattern: "*://music.adonais.cfd/*"
  };

  assert.equal(await OpenOrFocusUrl.call(commandContext(settings), sender, data), true);
  assert.equal(await OpenOrFocusUrl.call(commandContext(settings), sender, data), true);
  assert.deepEqual(calls, [
    ["tabs.query", { url: "*://music.adonais.cfd/*" }],
    ["tabs.create", {
      url: "https://music.adonais.cfd/",
      active: true,
      index: 0
    }],
    ["tabs.query", { url: "*://music.adonais.cfd/*" }],
    ["tabs.update", 91, { active: true }],
    ["windows.update", 12, { focused: true }]
  ]);
});

for (const focusWindow of [true, false]) {
  test(`OpenOrFocusUrl activates an existing tab with focusWindow=${focusWindow}`, async () => {
    const calls = [];
    globalThis.browser = {
      tabs: {
        async query (queryInfo) {
          calls.push(["tabs.query", queryInfo]);
          return [{ id: 91, windowId: 12 }];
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
      }
    };

    const result = await OpenOrFocusUrl.call(commandContext({
      targetUrl: "https://music.adonais.cfd/",
      matchPattern: "*://music.adonais.cfd/*",
      index: 0,
      focusWindow
    }), sender, data);

    assert.equal(result, true);
    assert.deepEqual(calls, [
      ["tabs.query", { url: "*://music.adonais.cfd/*" }],
      ["tabs.update", 91, { active: true }],
      ...(focusWindow ? [["windows.update", 12, { focused: true }]] : [])
    ]);
  });
}

test("OpenOrFocusUrl settings and English/Simplified Chinese locales are registered", async () => {
  const commands = JSON.parse(await readFile(
    new URL("../src/resources/json/commands.json", import.meta.url),
    "utf8"
  ));
  const english = JSON.parse(await readFile(
    new URL("../src/_locales/en/messages.json", import.meta.url),
    "utf8"
  ));
  const simplifiedChinese = JSON.parse(await readFile(
    new URL("../src/_locales/zh_CN/messages.json", import.meta.url),
    "utf8"
  ));
  const templates = await readFile(
    new URL("../src/views/options/fragments/command-setting-templates.inc", import.meta.url),
    "utf8"
  );

  assert.deepEqual(
    commands.find(({ command }) => command === "OpenOrFocusUrl"),
    {
      command: "OpenOrFocusUrl",
      settings: {
        targetUrl: "",
        matchPattern: "",
        cookieStoreId: "firefox-default",
        matchContainer: true,
        index: 0,
        focusWindow: true
      },
      permissions: ["cookies"],
      group: "open"
    }
  );
  assert.equal(commands.some(({ command }) => command === "OpenAdonaisMusic"), false);
  assert.equal(english.commandLabelOpenOrFocusUrl.message, "Open or focus URL");
  assert.equal(simplifiedChinese.commandLabelOpenOrFocusUrl.message, "打开或聚焦网址");

  for (const locale of [english, simplifiedChinese]) {
    for (const suffix of ["TargetUrl", "MatchPattern", "Index", "FocusWindow"]) {
      assert.equal(typeof locale[`commandSettingLabelOpenOrFocus${suffix}`]?.message, "string");
      assert.equal(typeof locale[`commandSettingDescriptionOpenOrFocus${suffix}`]?.message, "string");
    }
    assert.equal(typeof locale.commandSettingLabelContextualIdentity?.message, "string");
    assert.equal(typeof locale.commandSettingDescriptionOpenOrFocusContextualIdentity?.message, "string");
    assert.equal(typeof locale.commandSettingLabelOpenOrFocusMatchContainer?.message, "string");
    assert.equal(typeof locale.commandSettingDescriptionOpenOrFocusMatchContainer?.message, "string");
  }

  const settingTemplates = [...templates.matchAll(
    /<template data-commands="OpenOrFocusUrl">([\s\S]*?)<\/template>/g
  )].map((match) => match[1]);
  const settingNames = settingTemplates.map((template) => {
    return template.match(/\bname="([^"]+)"/)?.[1];
  });
  assert.deepEqual(settingNames, [
    "targetUrl",
    "matchPattern",
    "cookieStoreId",
    "matchContainer",
    "index",
    "focusWindow"
  ]);

  const indexTemplate = settingTemplates.find((template) => template.includes('name="index"'));
  assert.match(indexTemplate, /type="number"/);
  assert.doesNotMatch(indexTemplate, /\brequired=/);
});

for (const { targetFrame, expectedOptions } of [
  { targetFrame: "sourceFrame", expectedOptions: { frameId: 7 } },
  { targetFrame: "topFrame", expectedOptions: { frameId: 0 } },
  { targetFrame: "allFrames", expectedOptions: {} }
]) {
  test(`ExecuteUserScript preserves ${targetFrame} routing`, async () => {
    let sentMessage;
    globalThis.browser = {
      tabs: {
        async sendMessage (...args) {
          sentMessage = args;
          return true;
        }
      }
    };

    const result = await ExecuteUserScript.call(commandContext({
      targetFrame,
      userScript: "return Promise.resolve(true);"
    }), sender, data);

    assert.equal(result, true);
    assert.deepEqual(sentMessage, [
      42,
      {
        subject: "executeUserScript",
        data: "return Promise.resolve(true);"
      },
      expectedOptions
    ]);
  });
}

test("ExecuteUserScript logs structured CSP diagnostics and preserves boolean fallback semantics", async () => {
  const logs = [];
  const cspFailure = {
    success: false,
    stage: "compile",
    frameUrl: "https://github.com/",
    topFrame: true,
    error: {
      name: "EvalError",
      message: "call to Function() blocked by CSP",
      stack: "EvalError: call to Function() blocked by CSP"
    }
  };
  console.error = (...args) => logs.push(args);
  globalThis.browser = {
    tabs: {
      async sendMessage () {
        return cspFailure;
      }
    }
  };

  const result = await ExecuteUserScript.call(commandContext({
    targetFrame: "topFrame",
    userScript: "return API.tabs.query({});"
  }), sender, data);

  assert.equal(result, false);
  assert.equal(logs.length, 1);
  assert.equal(logs[0][0], "[Gesturefy] User script execution failed:");
  assert.deepEqual(logs[0][1], {
    tabId: 42,
    targetFrame: "topFrame",
    frameId: 0,
    stage: "compile",
    frameUrl: "https://github.com/",
    topFrame: true,
    error: cspFailure.error
  });
});

test("ExecuteUserScript still accepts legacy boolean responses", async () => {
  for (const response of [true, false]) {
    globalThis.browser = {
      tabs: {
        async sendMessage () {
          return response;
        }
      }
    };

    const result = await ExecuteUserScript.call(commandContext({
      targetFrame: "sourceFrame",
      userScript: ""
    }), sender, data);

    assert.equal(result, response);
  }
});

test("ExecuteUserScript rejects malformed responses without changing the command contract", async () => {
  const logs = [];
  console.error = (...args) => logs.push(args);
  globalThis.browser = {
    tabs: {
      async sendMessage () {
        return { success: true };
      }
    }
  };

  const result = await ExecuteUserScript.call(commandContext({
    targetFrame: "sourceFrame",
    userScript: ""
  }), sender, data);

  assert.equal(result, false);
  assert.equal(logs[0][0], "[Gesturefy] Invalid user script execution response:");
});
