import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const runnerSource = await readFile(
  new URL("../src/core/helpers/user-script-runner.mjs", import.meta.url),
  "utf8"
);

function loadRunner ({
  frameUrl,
  topFrame = true,
  FunctionConstructor = Function,
  sendMessage = async () => undefined
}) {
  const listeners = [];
  const logs = [];
  const windowObject = {
    Error,
    Function,
    Promise,
    TARGET: { id: "gesture-target" },
    location: { href: frameUrl }
  };
  windowObject.top = topFrame ? windowObject : {};
  windowObject.wrappedJSObject = {
    Function: FunctionConstructor
  };

  const context = vm.createContext({
    browser: {
      runtime: {
        onMessage: {
          addListener (listener) {
            listeners.push(listener);
          }
        },
        sendMessage
      }
    },
    clearTimeout,
    cloneInto (value) {
      return value;
    },
    console: {
      debug (...args) {
        logs.push(["debug", ...args]);
      },
      error (...args) {
        logs.push(["error", ...args]);
      },
      warn (...args) {
        logs.push(["warn", ...args]);
      }
    },
    Promise,
    setTimeout,
    window: windowObject
  });

  vm.runInContext(runnerSource, context, {
    filename: "user-script-runner.mjs"
  });

  assert.equal(listeners.length, 1);
  return {
    execute (source) {
      return listeners[0]({
        subject: "executeUserScript",
        data: source
      });
    },
    logs
  };
}

function cspBlockedFunction () {
  throw new EvalError("call to Function() blocked by CSP");
}

test("example.com completes when Function construction is allowed", async () => {
  const runner = loadRunner({
    frameUrl: "https://example.com/",
    topFrame: true
  });

  const response = await runner.execute("return Promise.resolve('completed');");

  assert.equal(response, true);
});

for (const frameUrl of ["https://github.com/", "https://chatgpt.com/"]) {
  test(`${new URL(frameUrl).hostname} returns clone-safe compile-stage CSP diagnostics`, async () => {
    const runner = loadRunner({
      frameUrl,
      topFrame: true,
      FunctionConstructor: cspBlockedFunction
    });

    const response = await runner.execute("return API.tabs.query({});");

    assert.equal(response.success, false);
    assert.equal(response.stage, "compile");
    assert.equal(response.frameUrl, frameUrl);
    assert.equal(response.topFrame, true);
    assert.equal(response.error.name, "EvalError");
    assert.equal(response.error.message, "call to Function() blocked by CSP");
    assert.match(response.error.stack, /^EvalError: call to Function\(\) blocked by CSP/);
    assert.doesNotThrow(() => structuredClone(response));
  });
}

test("compile diagnostics identify a non-top frame", async () => {
  const runner = loadRunner({
    frameUrl: "https://github.com/embedded",
    topFrame: false,
    FunctionConstructor: cspBlockedFunction
  });

  const response = await runner.execute("");

  assert.equal(response.stage, "compile");
  assert.equal(response.frameUrl, "https://github.com/embedded");
  assert.equal(response.topFrame, false);
});

test("synchronous exceptions are reported as runtime failures", async () => {
  const runner = loadRunner({ frameUrl: "https://example.com/" });

  const response = await runner.execute("throw new TypeError('synchronous failure');");

  assert.equal(response.success, false);
  assert.equal(response.stage, "runtime");
  assert.equal(response.error.name, "TypeError");
  assert.equal(response.error.message, "synchronous failure");
});

test("returned Promise rejections are awaited and reported as runtime failures", async () => {
  const runner = loadRunner({ frameUrl: "https://example.com/" });

  const response = await runner.execute(
    "return Promise.reject(new RangeError('asynchronous failure'));"
  );

  assert.equal(response.success, false);
  assert.equal(response.stage, "runtime");
  assert.equal(response.error.name, "RangeError");
  assert.equal(response.error.message, "asynchronous failure");
});

test("returned API Promises remain pending until the background response arrives", async () => {
  let resolveBackgroundCall;
  const runner = loadRunner({
    frameUrl: "https://example.com/",
    sendMessage () {
      return new Promise((resolve) => {
        resolveBackgroundCall = resolve;
      });
    }
  });

  let settled = false;
  const execution = runner.execute("return API.tabs.query({}).then(() => true);");
  execution.then(() => {
    settled = true;
  });

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(settled, false);

  resolveBackgroundCall({
    type: "gesturefyBackgroundScriptAPICallResponse",
    success: true,
    value: []
  });
  assert.equal(await execution, true);
});

test("background API Error details propagate into the structured runtime result", async () => {
  const runner = loadRunner({
    frameUrl: "https://example.com/",
    async sendMessage () {
      return {
        type: "gesturefyBackgroundScriptAPICallResponse",
        success: false,
        error: {
          name: "NotAllowedError",
          message: "Permission denied",
          stack: "NotAllowedError: Permission denied"
        }
      };
    }
  });

  const response = await runner.execute("return API.tabs.query({});");

  assert.equal(response.success, false);
  assert.equal(response.stage, "runtime");
  assert.deepEqual(
    JSON.parse(JSON.stringify(response.error)),
    {
      name: "NotAllowedError",
      message: "Permission denied",
      stack: "NotAllowedError: Permission denied"
    }
  );
});

test("only an explicit false remains an intentional boolean failure", async () => {
  const runner = loadRunner({ frameUrl: "https://example.com/" });

  assert.equal(await runner.execute("return false;"), false);
  assert.equal(await runner.execute("return undefined;"), true);
  assert.equal(await runner.execute("return 0;"), true);
});
