# CSP-safe `ExecuteUserScript` architecture

## Scope and current finding

This document is analysis only. It does **not** migrate the extension to `userScripts`, `tabs.executeScript`, or Manifest V3.

The current Firefox MV2 implementation compiles user code in the host-page realm:

```js
new window.wrappedJSObject.Function("TARGET", "API", source)
```

That preserves page-world behavior and prevents the script from inheriting WebExtension privileges, but it also makes compilation subject to the page's Content Security Policy. On pages whose `script-src` does not allow `'unsafe-eval'` (including the observed GitHub and ChatGPT cases), Firefox throws an `EvalError` before any user-script statement or `API.*` call can run.

The Promise waiting and background API error propagation added in `5fccceda2c9e4592945126bfaf21e81ca65830cc` remain valid after a script starts. They cannot bypass a CSP failure during `Function` construction.

The current short-term behavior is therefore:

- keep the page-realm security boundary and existing Promise semantics;
- return clone-safe structured diagnostics for compile/runtime exceptions;
- use configurable native background commands, such as `OpenOrFocusUrl`, for workflows that only need WebExtension APIs;
- do not weaken the extension CSP with `'unsafe-eval'`.

## Required behavior for a replacement

A general replacement should preserve or explicitly version these contracts:

1. Execute stored, user-supplied source without depending on the host page's `unsafe-eval` policy.
2. Do not silently grant that source the extension's host permissions or WebExtension APIs.
3. Preserve `TARGET` or define a documented replacement for identifying the gesture target.
4. Expose only the currently allowlisted `API.tabs.*` and `API.windows.*` operations through a validated bridge.
5. Wait for a returned Promise; treat only an explicit `false` as an intentional command failure.
6. Support source-frame, top-frame, and all-frame targeting with deterministic per-frame results.
7. Return clone-safe stage, frame URL, frame identity, and error diagnostics.

## A. Firefox MV2 legacy `browser.userScripts`

The legacy API is available to Firefox Manifest V2 extensions. It requires a `user_scripts` manifest key (even `{}`), and `browser.userScripts.register()` accepts code plus URL/frame/run-at registration options. Registered code runs in an isolated user-script sandbox with DOM access but no direct WebExtension API access. An optional packaged API script can use `userScripts.onBeforeScript` and `defineGlobals()` to expose a restricted API.

### Advantages

- Browser-managed compilation is not the page's `Function()` call and is therefore the strongest MV2 candidate for avoiding host-page `unsafe-eval` restrictions.
- Its sandbox is much closer to the current least-privilege intent than a content script.
- The API script can implement a narrow, audited bridge instead of exposing general extension authority.

### Integration costs and open issues

- Legacy `register()` is registration-oriented, not an on-demand equivalent of MV3 `execute()`. A registration applies to matching documents; it is not a simple way to inject arbitrary code into an already-loaded frame at gesture time.
- Registrations are tied to the lifetime of the extension page and their returned `RegisteredUserScript` objects. Gesturefy's persistent MV2 background page can retain them, but startup, settings changes, unregistering, and extension updates need lifecycle management.
- Existing pages generally need a reload after a new registration. A temporary register/reload/unregister flow would change page state and is not an acceptable transparent implementation.
- An on-demand design would likely pre-register generated wrappers and activate them through an API-script bridge. That requires stable command IDs, a per-document dispatcher, result correlation/timeouts, and careful frame routing.
- The current `window.TARGET` lives in Gesturefy's content-script world. It cannot simply be passed as a DOM object through runtime messaging. A prototype must define a safe target handoff (for example, API-script-side event tracking or a short-lived DOM marker) and test closed shadow roots and nested frames.
- Isolated-sandbox semantics differ from the current page realm. Scripts that depend on page JavaScript globals, prototypes, or object identity may need compatibility guidance.
- `allFrames` needs explicit result aggregation. The current `tabs.sendMessage` call can execute multiple receivers while exposing only one browser-selected response.

### Assessment

This is the preferred MV2 research path when preserving least privilege is more important than immediate compatibility. It should be prototyped separately, with migration and reload behavior treated as product-visible changes.

## B. MV3 `browser.userScripts.execute()`

The current MV3 API has an on-demand `execute()` operation with `target.tabId`, `frameIds`/`documentIds`, or `allFrames`, plus a default isolated `USER_SCRIPT` world. Firefox requires the optional `userScripts` permission and matching host permissions. The operation returns per-frame execution outcomes.

### Advantages

- It directly matches gesture-time execution and frame targeting.
- The default `USER_SCRIPT` world does not expose ordinary extension APIs and is isolated from the host page and other extensions.
- `userScripts.configureWorld()` can enable dedicated messaging. Background code receives it through `runtime.onUserScriptMessage`/`onUserScriptConnect`, which makes the less-trusted source explicit and allows a strict allowlist.
- Per-frame results can replace the current ambiguous all-frame response.

### Migration requirements

- Gesturefy is currently MV2 with a persistent background page. Moving to MV3 affects the background lifecycle, manifest permissions, registration restoration, and commands that depend on background-page DOM APIs. It is not a local replacement of one function call.
- The restricted `API` bridge must validate namespace, method, arguments, sender tab/frame, and command correlation. User-script messages must never be forwarded as arbitrary `browser[namespace][method]` calls.
- `TARGET` still needs a cross-world design. Embedding a selector alone is not identity-safe; a random short-lived marker or coordinated target tracker needs threat and compatibility testing.
- The default isolated world can differ from page-realm behavior. Using `world: "MAIN"` for compatibility would expose the script to the page and weaken isolation, so it should not be the default.
- Permission request/denial UX and update-time restoration must be designed before migration.

### Assessment

This is the preferred long-term architecture. Implement it as part of an explicit MV3 project, not in the current CSP diagnostic patch.

## C. MV2 `browser.tabs.executeScript({ code })`

`tabs.executeScript` injects code as an extension content script. It is not compiled by the host page's `Function()` and therefore avoids the observed page CSP failure, but it changes the trust boundary.

A user script injected this way can run in Gesturefy's content-script world. In this repository, dynamically injected command code already shares globals such as `TARGET` with the main content bundle. Arbitrary user source could therefore:

- access content-script-available WebExtension APIs and `browser.runtime` messaging;
- impersonate internal messages unless every receiver authenticates and validates them;
- read or modify Gesturefy content-script globals and state;
- use the extension's host access and bridge behavior in ways unavailable to the current page-realm script;
- deliberately reach the page realm through Firefox-specific wrappers.

Shadowing `browser`, `window`, or `globalThis` in a wrapper is not a security sandbox; JavaScript provides many ways to recover global objects and constructors. A fixed packaged runner does not solve this if it must call `eval`/`Function` to compile dynamic source, and adding `'unsafe-eval'` merely moves the unsafe compilation into a more privileged realm.

### Assessment

Do not use `tabs.executeScript({code: userSource})` as the production replacement unless Gesturefy explicitly reclassifies all user scripts as fully trusted extension code and presents that security change to users. It can be useful only in a controlled prototype or for fixed, extension-owned command code.

## Recommendation

1. Keep the current structured diagnostics and native-background-command escape hatch.
2. Build a separate MV2 legacy `userScripts` prototype to measure registration lifecycle, target handoff, page reload requirements, and script compatibility.
3. Specify a versioned result protocol with per-frame aggregation before changing `allFrames`.
4. Plan MV3 `userScripts.execute()` as the long-term implementation, including optional permission UX and a dedicated, validated message bridge.
5. Reject `'unsafe-eval'` in the extension CSP and direct `tabs.executeScript({code: userSource})` as default solutions.

## Validation record (2026-07-13)

A fresh headless Firefox 152.0.5 profile loaded a temporary integration extension using the production `user-script-runner.mjs` and command functions:

- `https://example.com/`: top-frame Promise script completed with `true`.
- `https://github.com/` and `https://chatgpt.com/`: both returned `success: false`, `stage: "compile"`, the exact frame URL, `topFrame: true`, and `EvalError: call to Function() blocked by CSP`; `ExecuteUserScript` printed the same fields in the background console and returned boolean `false` for command fallback compatibility.
- Controlled top-frame fixture: exactly frame `0` called the bridged API.
- Controlled all-frame fixture: both frame `0` and the child frame called the bridged API. This confirms execution fan-out, not deterministic result aggregation.
- `OpenOrFocusUrl`: two independently configured command instances, triggered with GitHub and ChatGPT as their source tabs, used different target URLs and match patterns. Each first invocation created its configured tab; later invocations reused and activated the matching tabs without creating duplicates. One command used index `0`; the other left index blank so Firefox selected the position.

These results validate Firefox behavior on Linux, not the originally observed Windows installation. The checked-in Node tests reproduce the protocol and routing cases without relying on external websites.

## References

- [MDN: `userScripts` (legacy MV2)](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/userScripts_legacy)
- [MDN: legacy `userScripts.register()`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/userScripts_legacy/register)
- [MDN: `user_scripts` manifest key](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/user_scripts)
- [MDN: MV3 `userScripts`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/userScripts)
- [MDN: MV3 `userScripts.execute()`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/userScripts/execute)
- [MDN: MV2 `tabs.executeScript()`](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/executeScript)
