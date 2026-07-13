The `content.bundle.js` file is the generated version of `src/core/content.mjs`. It is required until WebExtensions support ES modules in content scripts.

Do not edit `content.bundle.js` directly. The Rollup configuration is committed at `src/rollup.config.js`, and the exact Rollup version is locked in the repository-level `package.json` and `package-lock.json`.

From the repository root, rebuild the bundle with:

```bash
npm ci
npm run build
```

The output is written to:

```text
src/core/bundle/content.bundle.js
```

See [`BUILD.md`](../../../BUILD.md) for the complete reproducible-build and AMO packaging instructions.

___

Related bugs:
- https://bugzilla.mozilla.org/show_bug.cgi?id=1451545
- https://bugzilla.mozilla.org/show_bug.cgi?id=1536094
