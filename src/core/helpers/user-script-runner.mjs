/**
 * User Script Controller
 * helper to safely execute custom user scripts in the page context
 * will hopefully one day be replaced with https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/userScripts
 **/

//  This script is using content script specific functions like cloneInto so it should only be run as a content script (thus not in the installation page)
if (typeof cloneInto !== "function") console.warn("User scripts are disabled on this page.");

else {

const API_CALL_TIMEOUT = 10000;
const BACKGROUND_API_CALL_RESPONSE_TYPE = "gesturefyBackgroundScriptAPICallResponse";

// add the message event listener
browser.runtime.onMessage.addListener(handleMessage);


/**
 * Handles user script execution messages from the user script command
 **/

// Do not use an async method here because this would block every other message listener.
// Instead promises are returned when appropriate.
// See: https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/Runtime/onMessage
function handleMessage (message, sender, sendResponse) {
  if (message.subject !== "executeUserScript") return false;

  const executionContext = {
    url: window.location.href,
    topFrame: window === window.top
  };
  console.debug("[Gesturefy] User script execution request received:", executionContext);

  // create function in page script scope (not content script scope)
  // so it is not executed as privileged extension code and thus has no access to webextension apis
  // this also prevents interference with the extension code
  try {
    const executeUserScript = new window.wrappedJSObject.Function("TARGET", "API", message.data);

    // Async user scripts must return their promise so completion can be observed here.
    return Promise.resolve(executeUserScript(window.TARGET, API))
      // interpret every value as true (success) and only an explicit false as failure
      .then((returnValue) => {
        const isSuccessful = returnValue !== false;
        console.debug("[Gesturefy] User script execution completed:", {
          ...executionContext,
          isSuccessful: isSuccessful
        });
        return isSuccessful;
      })
      .catch((error) => {
        console.error(
          "[Gesturefy] User script failed:",
          error?.wrappedJSObject ?? error
        );
        return false;
      });
  }
  // catch CSP and synchronous execution errors
  // this allows to declare a fallback command via the multi purpose command
  catch(error) {
    console.error(
      "[Gesturefy] Unable to start user script:",
      error?.wrappedJSObject ?? error
    );
    return Promise.resolve(false);
  }
}


/**
 * Build API function object
 **/
const API = cloneInto({
  tabs: {
    query: apiFunctionCallHandler.bind(null, "tabs", "query"),
    create: apiFunctionCallHandler.bind(null, "tabs", "create"),
    remove: apiFunctionCallHandler.bind(null, "tabs", "remove"),
    update: apiFunctionCallHandler.bind(null, "tabs", "update"),
    duplicate: apiFunctionCallHandler.bind(null, "tabs", "duplicate"),
    goBack: apiFunctionCallHandler.bind(null, "tabs", "goBack"),
    goForward: apiFunctionCallHandler.bind(null, "tabs", "goForward"),
    move: apiFunctionCallHandler.bind(null, "tabs", "move")
  },
  windows: {
    get: apiFunctionCallHandler.bind(null, "windows", "get"),
    getCurrent: apiFunctionCallHandler.bind(null, "windows", "getCurrent"),
    create: apiFunctionCallHandler.bind(null, "windows", "create"),
    remove: apiFunctionCallHandler.bind(null, "windows", "remove"),
    update: apiFunctionCallHandler.bind(null, "windows", "update"),
  }
}, window.wrappedJSObject, { cloneFunctions: true });


/**
 * Forwards function calls to the background script and returns their values
 **/
function apiFunctionCallHandler (nameSpace, functionName, ...args) {
  const callName = `${nameSpace}.${functionName}`;
  console.debug(`[Gesturefy] API call started: ${callName}`);

  return new window.Promise((resolve, reject) => {
    let settled = false;
    let timeoutId;

    const rejectWithError = (reason, logMessage = `[Gesturefy] API call failed: ${callName}`) => {
      if (settled) return;

      settled = true;
      clearTimeout(timeoutId);

      const error = createPageError(reason);
      console.error(logMessage, error.wrappedJSObject ?? error);
      reject(error);
    };

    timeoutId = setTimeout(() => {
      rejectWithError({
        name: "TimeoutError",
        message: `API call timed out after ${API_CALL_TIMEOUT} ms: ${callName}`
      });
    }, API_CALL_TIMEOUT);

    let responsePromise;
    try {
      responsePromise = browser.runtime.sendMessage({
        subject: "backgroundScriptAPICall",
        data: {
          "nameSpace": nameSpace,
          "functionName": functionName,
          "parameter": args
        }
      });
    }
    catch(error) {
      rejectWithError(error);
      return;
    }

    responsePromise.then((response) => {
      if (settled) return;

      try {
        let value = response;

        if (response?.type === BACKGROUND_API_CALL_RESPONSE_TYPE) {
          if (!response.success) {
            rejectWithError(response.error);
            return;
          }
          value = response.value;
        }

        const clonedValue = cloneInto(value, window.wrappedJSObject);

        settled = true;
        clearTimeout(timeoutId);
        console.debug(`[Gesturefy] API call completed: ${callName}`);
        resolve(clonedValue);
      }
      catch(error) {
        rejectWithError(
          error,
          `[Gesturefy] Unable to return API result: ${callName}`
        );
      }
    }, rejectWithError);
  });
}


/**
 * Rebuilds an Error in page scope from a runtime error or serialized background error
 **/
function createPageError (reason) {
  const message = (typeof reason?.message === "string")
    ? reason.message
    : String(reason ?? "Unknown error");
  const error = new window.Error(message);
  // Assign through the waived Xray so page code sees the restored properties.
  const pageError = error.wrappedJSObject ?? error;

  if (typeof reason?.name === "string") pageError.name = reason.name;
  if (typeof reason?.stack === "string") {
    try {
      pageError.stack = reason.stack;
    }
    catch(error) {
      // Some page realms expose a read-only stack property. The message is still preserved.
    }
  }

  return error;
}

}