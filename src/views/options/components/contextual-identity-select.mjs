import {
  COOKIE_STORE_PERMISSION,
  DEFAULT_COOKIE_STORE_ID
} from "/core/helpers/contextual-identity-constants.mjs";

const REQUIRED_PERMISSIONS = [COOKIE_STORE_PERMISSION];
const CONTEXTUAL_IDENTITY_COMMANDS = new Set([
  "OpenLinkInContainer",
  "OpenCustomURLInContainer",
  "OpenOrFocusUrl"
]);
const LEGACY_COMMAND_SETTING_DEFAULTS = {
  OpenOrFocusUrl: {
    cookieStoreId: DEFAULT_COOKIE_STORE_ID,
    matchContainer: false,
    index: 0,
    focusWindow: true
  }
};

const STATUS_MESSAGES = {
  loading: "commandSettingStatusContextualIdentityLoading",
  permissionRequired: "commandSettingStatusContextualIdentityPermissionRequired",
  apiUnavailable: "commandSettingStatusContextualIdentityApiUnavailable",
  loadFailed: "commandSettingStatusContextualIdentityLoadFailed",
  empty: "commandSettingStatusContextualIdentityEmpty",
  missing: "commandSettingStatusContextualIdentityMissing"
};

const AVAILABLE_IDENTITY_IDS = new WeakMap();
const COOKIE_STORE_PERMISSION_GRANTED = new WeakMap();
const IDENTITY_WARNINGS = new WeakMap();
const INITIALIZED_SELECTS = new WeakSet();

function getMessage (name) {
  return browser.i18n.getMessage(name);
}

function createOption (value, label, { disabled = false, selected = false } = {}) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  option.disabled = disabled;
  option.selected = selected;
  return option;
}

function setStatus (select, status) {
  const statusElement = select.closest(".cb-setting")?.querySelector("[data-contextual-identities-status]");
  if (!statusElement) return;

  statusElement.hidden = !status;
  statusElement.textContent = status ? getMessage(STATUS_MESSAGES[status]) : "";
}

function setValidity (select, valid) {
  select.dataset.contextualIdentityValid = String(valid);

  if (typeof CustomEvent === "function") {
    select.dispatchEvent(new CustomEvent("contextual-identity-validity", {
      bubbles: true,
      composed: true,
      detail: { valid }
    }));
  }
}

function isSelectedIdentityValid (select) {
  const identityExists = AVAILABLE_IDENTITY_IDS.get(select)?.has(select.value) ?? false;
  const permissionGranted = COOKIE_STORE_PERMISSION_GRANTED.get(select) ?? false;
  return (
    identityExists &&
    (select.value === DEFAULT_COOKIE_STORE_ID || permissionGranted)
  );
}

function initializeSelectEvents (select) {
  if (INITIALIZED_SELECTS.has(select)) return;
  INITIALIZED_SELECTS.add(select);

  select.addEventListener("change", () => {
    const valid = isSelectedIdentityValid(select);
    setValidity(select, valid);
    setStatus(
      select,
      IDENTITY_WARNINGS.get(select) ?? (valid ? null : (select.value ? "missing" : null))
    );
  });
}

function showLoadingState (select, selectedCookieStoreId) {
  const selectedId = typeof selectedCookieStoreId === "string" ? selectedCookieStoreId : "";
  const option = createOption(
    selectedId,
    getMessage(STATUS_MESSAGES.loading),
    { selected: true }
  );

  select.replaceChildren(option);
  select.disabled = true;
  select.value = selectedId;
  AVAILABLE_IDENTITY_IDS.set(select, new Set());
  COOKIE_STORE_PERMISSION_GRANTED.set(select, false);
  IDENTITY_WARNINGS.delete(select);
  setValidity(select, false);
  setStatus(select, "loading");
}

async function loadContextualIdentities () {
  let cookieStorePermissionGranted = false;
  let permissionWarning = null;

  if (typeof browser.permissions?.contains !== "function") {
    permissionWarning = "apiUnavailable";
  }
  else {
    try {
      cookieStorePermissionGranted = await browser.permissions.contains({
        permissions: REQUIRED_PERMISSIONS
      });
      if (!cookieStorePermissionGranted) permissionWarning = "permissionRequired";
    }
    catch (error) {
      permissionWarning = "apiUnavailable";
    }
  }

  const defaultIdentity = {
    cookieStoreId: DEFAULT_COOKIE_STORE_ID,
    name: getMessage("commandSettingOptionDefaultContextualIdentity")
  };
  let identities = [];
  let identityWarning = null;

  if (typeof browser.contextualIdentities?.query !== "function") {
    identityWarning = "apiUnavailable";
  }
  else {
    try {
      identities = await browser.contextualIdentities.query({});
      if (!Array.isArray(identities)) {
        identities = [];
        identityWarning = "loadFailed";
      }
    }
    catch (error) {
      identityWarning = "loadFailed";
    }
  }

  const result = {
    status: "ready",
    cookieStorePermissionGranted,
    identities: [
      defaultIdentity,
      ...identities.filter((identity) => {
        return identity?.cookieStoreId !== DEFAULT_COOKIE_STORE_ID;
      })
    ]
  };
  const warning = permissionWarning ?? identityWarning;
  if (warning) result.warning = warning;
  return result;
}

export function renderContextualIdentitySelect (select, result, selectedCookieStoreId) {
  const selectedId = typeof selectedCookieStoreId === "string" ? selectedCookieStoreId : "";
  const identities = Array.isArray(result.identities)
    ? result.identities.filter((identity) => {
      return (
        typeof identity?.cookieStoreId === "string" &&
        typeof identity?.name === "string"
      );
    })
    : [];

  select.replaceChildren();

  if (result.status !== "ready" && result.status !== "empty") {
    const label = selectedId
      ? getMessage("commandSettingOptionContextualIdentityUnavailable")
      : getMessage(STATUS_MESSAGES[result.status] ?? STATUS_MESSAGES.loadFailed);
    select.append(createOption(selectedId, label, { selected: true }));
    select.disabled = true;
    select.value = selectedId;
    AVAILABLE_IDENTITY_IDS.set(select, new Set());
    COOKIE_STORE_PERMISSION_GRANTED.set(select, false);
    IDENTITY_WARNINGS.set(
      select,
      result.status in STATUS_MESSAGES ? result.status : "loadFailed"
    );
    setValidity(select, false);
    setStatus(select, IDENTITY_WARNINGS.get(select));
    return;
  }

  const availableIds = new Set(identities.map(({ cookieStoreId }) => cookieStoreId));
  const selectedIdentityExists = availableIds.has(selectedId);
  const cookieStorePermissionGranted = result.cookieStorePermissionGranted ?? true;
  const selectedIdentityValid = (
    selectedIdentityExists &&
    (selectedId === DEFAULT_COOKIE_STORE_ID || cookieStorePermissionGranted)
  );

  if (selectedId && !selectedIdentityExists) {
    select.append(createOption(
      selectedId,
      getMessage("commandSettingOptionContextualIdentityUnavailable"),
      { disabled: true, selected: true }
    ));
  }
  else if (!selectedId) {
    select.append(createOption(
      "",
      getMessage("commandSettingOptionContextualIdentitySelect"),
      { disabled: true, selected: true }
    ));
  }

  for (const identity of identities) {
    select.append(createOption(
      identity.cookieStoreId,
      identity.name,
      {
        disabled: (
          identity.cookieStoreId !== DEFAULT_COOKIE_STORE_ID &&
          !cookieStorePermissionGranted
        ),
        selected: identity.cookieStoreId === selectedId
      }
    ));
  }

  select.disabled = identities.length === 0;
  select.value = selectedId;
  AVAILABLE_IDENTITY_IDS.set(select, availableIds);
  COOKIE_STORE_PERMISSION_GRANTED.set(select, cookieStorePermissionGranted);
  if (result.warning) IDENTITY_WARNINGS.set(select, result.warning);
  else IDENTITY_WARNINGS.delete(select);
  setValidity(select, selectedIdentityValid);

  if (result.warning) setStatus(select, result.warning);
  else if (selectedId && !selectedIdentityExists) setStatus(select, "missing");
  else if (identities.length === 0) setStatus(select, "empty");
  else setStatus(select, null);
}

export function initializeContextualIdentitySelects (root, getSelectedValue) {
  const selects = Array.from(root.querySelectorAll("select[data-contextual-identities]"));
  if (selects.length === 0) return Promise.resolve();

  for (const select of selects) {
    initializeSelectEvents(select);
    const selectedValue = getSelectedValue(select.name) ?? select.dataset.defaultValue;
    showLoadingState(select, selectedValue);
  }

  return loadContextualIdentities().then((result) => {
    for (const select of selects) {
      renderContextualIdentitySelect(select, result, select.value);
    }
  });
}

export function hasValidContextualIdentitySettings (root) {
  const identitySelects = Array.from(
    root.querySelectorAll("select[data-contextual-identities]")
  );
  const identitySettingsAreValid = identitySelects.every((select) => {
    return select.dataset.contextualIdentityValid === "true";
  });
  const identityScopedMatchingEnabled = Array.from(
    root.querySelectorAll('[name="matchContainer"]')
  ).some((element) => element.checked);
  const identityScopeSettingsAreValid = (
    !identityScopedMatchingEnabled ||
    identitySelects.every((select) => {
      return COOKIE_STORE_PERMISSION_GRANTED.get(select) === true;
    })
  );
  const nestedSettingsAreValid = Array.from(
    root.querySelectorAll("command-multi-select")
  ).every((element) => element.settingsValid);

  return (
    identitySettingsAreValid &&
    identityScopeSettingsAreValid &&
    nestedSettingsAreValid
  );
}

export function isContextualIdentityCommand (commandName) {
  return CONTEXTUAL_IDENTITY_COMMANDS.has(commandName);
}

export function getEffectiveCommandSetting (command, settingName) {
  if (command.hasSetting(settingName)) return command.getSetting(settingName);
  return LEGACY_COMMAND_SETTING_DEFAULTS[command.getName()]?.[settingName];
}

export { loadContextualIdentities, REQUIRED_PERMISSIONS };
