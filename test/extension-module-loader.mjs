import { pathToFileURL } from "node:url";
import path from "node:path";

const sourceRoot = path.resolve(import.meta.dirname, "../src");

export async function resolve (specifier, context, nextResolve) {
  if (specifier.startsWith("/")) {
    const sourcePath = path.join(sourceRoot, specifier.slice(1));
    return nextResolve(pathToFileURL(sourcePath).href, context);
  }

  return nextResolve(specifier, context);
}
