import { registerHooks } from "node:module";
import { extname } from "node:path";

// The full suite must never silently skip all PostgreSQL checks.
if (!process.env.TEST_DATABASE_URL) {
  throw new Error("Set TEST_DATABASE_URL to a disposable PostgreSQL database before running npm test.");
}

// Node's TypeScript loader needs explicit extensions for the imports Next resolves.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return nextResolve("next/dist/compiled/server-only/empty.js", context);
    }
    if (!specifier.startsWith(".") || extname(specifier) || !context.parentURL?.endsWith(".ts")) {
      return nextResolve(specifier, context);
    }
    return nextResolve(specifier + ".ts", context);
  },
});
