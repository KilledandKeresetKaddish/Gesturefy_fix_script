import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import {
  getEffectiveCommandSetting,
  hasValidContextualIdentitySettings,
  initializeContextualIdentitySelects,
  loadContextualIdentities,
  renderContextualIdentitySelect
} from "../src/views/options/components/contextual-identity-select.mjs";

class FakeSelect {
  constructor (statusElement) {
    this.name = "cookieStoreId";
    this.disabled = false;
    this.options = [];
    this.dataset = {};
    this._value = "";
    this._statusElement = statusElement;
    this._listeners = new Map();
  }

  replaceChildren (...options) {
    this.options = [...options];
    const selected = this.options.find((option) => option.selected);
    this._value = selected?.value ?? this.options[0]?.value ?? "";
  }

  append (...options) {
    this.options.push(...options);
    const selected = options.find((option) => option.selected);
    if (selected) this._value = selected.value;
  }

  get value () {
    return this._value;
  }

  set value (value) {
    this._value = this.options.some((option) => option.value === value) ? value : "";
    for (const option of this.options) option.selected = option.value === this._value;
  }

  addEventListener (type, listener) {
    this._listeners.set(type, listener);
  }

  dispatchEvent (event) {
    this._listeners.get(event.type)?.(event);
    return true;
  }

  closest () {
    return {
      querySelector: () => this._statusElement
    };
  }
}

function createFixture () {
  const status = { hidden: false, textContent: "" };
  const select = new FakeSelect(status);
  const root = {
    querySelectorAll () {
      return [select];
    }
  };
  return { root, select, status };
}

function optionValues (select) {
  return select.options.map(({ value, textContent, disabled }) => ({
    value,
    textContent,
    disabled
  }));
}

beforeEach(() => {
  globalThis.document = {
    createElement () {
      return {
        value: "",
        textContent: "",
        disabled: false,
        selected: false
      };
    }
  };
});

afterEach(() => {
  delete globalThis.browser;
  delete globalThis.document;
});

test("identity initialization preserves the saved ID while loading and displays current names", async () => {
  let resolveQuery;
  const queryResult = new Promise((resolve) => {
    resolveQuery = resolve;
  });
  globalThis.browser = {
    permissions: {
      async contains () {
        return true;
      }
    },
    contextualIdentities: {
      query () {
        return queryResult;
      }
    },
    i18n: {
      getMessage (name) {
        return name;
      }
    }
  };
  const { root, select, status } = createFixture();

  const initialized = initializeContextualIdentitySelects(
    root,
    () => "stable-identity-id"
  );

  assert.equal(select.value, "stable-identity-id");
  assert.equal(select.disabled, true);
  assert.equal(select.dataset.contextualIdentityValid, "false");
  assert.equal(status.textContent, "commandSettingStatusContextualIdentityLoading");

  resolveQuery([
    { cookieStoreId: "stable-identity-id", name: "Work (renamed)" },
    { cookieStoreId: "other-identity-id", name: "Shopping" }
  ]);
  await initialized;

  assert.equal(select.value, "stable-identity-id");
  assert.equal(select.disabled, false);
  assert.equal(select.dataset.contextualIdentityValid, "true");
  assert.equal(status.hidden, true);
  assert.deepEqual(optionValues(select), [
    {
      value: "firefox-default",
      textContent: "commandSettingOptionDefaultContextualIdentity",
      disabled: false
    },
    {
      value: "stable-identity-id",
      textContent: "Work (renamed)",
      disabled: false
    },
    {
      value: "other-identity-id",
      textContent: "Shopping",
      disabled: false
    }
  ]);
});

test("a deleted saved identity remains selected as unavailable and never falls back", () => {
  globalThis.browser = {
    i18n: {
      getMessage (name) {
        return name;
      }
    }
  };
  const { select, status } = createFixture();

  renderContextualIdentitySelect(select, {
    status: "ready",
    identities: [
      { cookieStoreId: "personal-identity", name: "Personal" },
      { cookieStoreId: "work-identity", name: "Work" }
    ]
  }, "deleted-identity");

  assert.equal(select.value, "deleted-identity");
  assert.equal(select.disabled, false);
  assert.equal(select.dataset.contextualIdentityValid, "false");
  assert.equal(status.hidden, false);
  assert.equal(status.textContent, "commandSettingStatusContextualIdentityMissing");
  assert.deepEqual(optionValues(select), [
    {
      value: "deleted-identity",
      textContent: "commandSettingOptionContextualIdentityUnavailable",
      disabled: true
    },
    {
      value: "personal-identity",
      textContent: "Personal",
      disabled: false
    },
    {
      value: "work-identity",
      textContent: "Work",
      disabled: false
    }
  ]);
});

test("a fresh identity select has a required placeholder and does not auto-select", () => {
  globalThis.browser = {
    i18n: {
      getMessage (name) {
        return name;
      }
    }
  };
  const { select, status } = createFixture();

  renderContextualIdentitySelect(select, {
    status: "ready",
    identities: [
      { cookieStoreId: "personal-identity", name: "Personal" }
    ]
  }, "");

  assert.equal(select.value, "");
  assert.equal(select.disabled, false);
  assert.equal(select.dataset.contextualIdentityValid, "false");
  assert.equal(status.hidden, true);
  assert.deepEqual(optionValues(select), [
    {
      value: "",
      textContent: "commandSettingOptionContextualIdentitySelect",
      disabled: true
    },
    {
      value: "personal-identity",
      textContent: "Personal",
      disabled: false
    }
  ]);
});

test("the main profile is available as a stable default identity", async () => {
  globalThis.browser = {
    permissions: {
      async contains () {
        return true;
      }
    },
    contextualIdentities: {
      async query () {
        return [];
      }
    },
    i18n: {
      getMessage (name) {
        return name;
      }
    }
  };
  const result = await loadContextualIdentities();
  const { select, status } = createFixture();

  assert.deepEqual(result, {
    status: "ready",
    cookieStorePermissionGranted: true,
    identities: [{
      cookieStoreId: "firefox-default",
      name: "commandSettingOptionDefaultContextualIdentity"
    }]
  });
  renderContextualIdentitySelect(select, result, "firefox-default");
  assert.equal(select.value, "firefox-default");
  assert.equal(select.dataset.contextualIdentityValid, "true");
  assert.equal(status.hidden, true);
});

test("empty identity lists display an explicit state without losing a saved ID", () => {
  globalThis.browser = {
    i18n: {
      getMessage (name) {
        return name;
      }
    }
  };

  for (const selectedId of ["", "saved-identity"]) {
    const { select, status } = createFixture();
    renderContextualIdentitySelect(select, {
      status: "empty",
      identities: []
    }, selectedId);

    assert.equal(select.value, selectedId);
    assert.equal(select.disabled, true);
    assert.equal(select.dataset.contextualIdentityValid, "false");
    assert.equal(
      status.textContent,
      selectedId
        ? "commandSettingStatusContextualIdentityMissing"
        : "commandSettingStatusContextualIdentityEmpty"
    );
  }
});

test("missing permission and unavailable identity APIs resolve to explicit states", async () => {
  let queryCalled = false;
  globalThis.browser = {
    permissions: {
      async contains (details) {
        assert.deepEqual(details, {
          permissions: ["cookies"]
        });
        return false;
      }
    },
    contextualIdentities: {
      async query () {
        queryCalled = true;
        return [];
      }
    }
  };

  globalThis.browser.i18n = {
    getMessage (name) {
      return name;
    }
  };
  assert.deepEqual(await loadContextualIdentities(), {
    status: "ready",
    warning: "permissionRequired",
    cookieStorePermissionGranted: false,
    identities: [{
      cookieStoreId: "firefox-default",
      name: "commandSettingOptionDefaultContextualIdentity"
    }]
  });
  assert.equal(queryCalled, true);

  globalThis.browser = {
    permissions: {
      async contains () {
        return true;
      }
    },
    i18n: {
      getMessage (name) {
        return name;
      }
    }
  };
  assert.deepEqual(await loadContextualIdentities(), {
    status: "ready",
    warning: "apiUnavailable",
    cookieStorePermissionGranted: true,
    identities: [{
      cookieStoreId: "firefox-default",
      name: "commandSettingOptionDefaultContextualIdentity"
    }]
  });

  globalThis.browser = {
    permissions: {
      async contains () {
        throw new Error("permission API failed");
      }
    },
    contextualIdentities: {
      async query () {
        return [];
      }
    },
    i18n: {
      getMessage (name) {
        return name;
      }
    }
  };
  assert.deepEqual(await loadContextualIdentities(), {
    status: "ready",
    warning: "apiUnavailable",
    cookieStorePermissionGranted: false,
    identities: [{
      cookieStoreId: "firefox-default",
      name: "commandSettingOptionDefaultContextualIdentity"
    }]
  });
});

test("the main profile remains valid without cookie permission unless matching is identity-scoped", () => {
  globalThis.browser = {
    i18n: {
      getMessage (name) {
        return name;
      }
    }
  };
  const { select, status } = createFixture();
  const matchContainer = { checked: false };
  const root = {
    querySelectorAll (selector) {
      if (selector === "select[data-contextual-identities]") return [select];
      if (selector === '[name="matchContainer"]') return [matchContainer];
      return [];
    }
  };

  renderContextualIdentitySelect(select, {
    status: "ready",
    warning: "permissionRequired",
    cookieStorePermissionGranted: false,
    identities: [
      {
        cookieStoreId: "firefox-default",
        name: "commandSettingOptionDefaultContextualIdentity"
      },
      { cookieStoreId: "work-identity", name: "Work" }
    ]
  }, "firefox-default");

  assert.equal(select.dataset.contextualIdentityValid, "true");
  assert.equal(status.textContent, "commandSettingStatusContextualIdentityPermissionRequired");
  assert.equal(select.options[1].disabled, true);
  assert.equal(hasValidContextualIdentitySettings(root), true);

  matchContainer.checked = true;
  assert.equal(hasValidContextualIdentitySettings(root), false);
});

test("legacy OpenOrFocusUrl settings keep their effective defaults when edited", () => {
  const settings = new Map([
    ["targetUrl", "https://example.com/"],
    ["matchPattern", "*://example.com/*"]
  ]);
  const command = {
    getName () {
      return "OpenOrFocusUrl";
    },
    hasSetting (name) {
      return settings.has(name);
    },
    getSetting (name) {
      return settings.get(name);
    }
  };

  assert.equal(getEffectiveCommandSetting(command, "cookieStoreId"), "firefox-default");
  assert.equal(getEffectiveCommandSetting(command, "matchContainer"), false);
  assert.equal(getEffectiveCommandSetting(command, "index"), 0);
  assert.equal(getEffectiveCommandSetting(command, "focusWindow"), true);
  assert.equal(getEffectiveCommandSetting(command, "targetUrl"), "https://example.com/");

  settings.set("matchContainer", true);
  assert.equal(getEffectiveCommandSetting(command, "matchContainer"), true);
});

test("identity validity is aggregated through nested command lists", () => {
  const createRoot = (selects, nestedLists = []) => ({
    querySelectorAll (selector) {
      return selector === "command-multi-select" ? nestedLists : selects;
    }
  });
  const validSelect = { dataset: { contextualIdentityValid: "true" } };
  const invalidSelect = { dataset: { contextualIdentityValid: "false" } };
  const innerList = {
    get settingsValid () {
      return hasValidContextualIdentitySettings(createRoot([invalidSelect]));
    }
  };
  const outerRoot = createRoot([validSelect], [innerList]);

  assert.equal(hasValidContextualIdentitySettings(outerRoot), false);
  invalidSelect.dataset.contextualIdentityValid = "true";
  assert.equal(hasValidContextualIdentitySettings(outerRoot), true);
});

test("rejected identity queries do not reject settings initialization", async () => {
  globalThis.browser = {
    permissions: {
      async contains () {
        return true;
      }
    },
    contextualIdentities: {
      async query () {
        throw new Error("contextual identities disabled");
      }
    },
    i18n: {
      getMessage (name) {
        return name;
      }
    }
  };
  const { root, select, status } = createFixture();

  await assert.doesNotReject(() => {
    return initializeContextualIdentitySelects(root, () => "saved-identity");
  });

  assert.equal(select.value, "saved-identity");
  assert.equal(select.disabled, false);
  assert.equal(select.dataset.contextualIdentityValid, "false");
  assert.equal(status.textContent, "commandSettingStatusContextualIdentityLoadFailed");
  assert.deepEqual(optionValues(select), [
    {
      value: "saved-identity",
      textContent: "commandSettingOptionContextualIdentityUnavailable",
      disabled: true
    },
    {
      value: "firefox-default",
      textContent: "commandSettingOptionDefaultContextualIdentity",
      disabled: false
    }
  ]);
});
