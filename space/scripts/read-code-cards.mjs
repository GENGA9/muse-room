import { readFileSync, statSync } from "node:fs";
import * as nodeModule from "node:module";
import { fileURLToPath } from "node:url";
import { cardsIn } from "./card-shape.mjs";

function isFile(url) {
  try {
    return statSync(fileURLToPath(url)).isFile();
  } catch {
    return false;
  }
}

function readTypeScriptWithoutBuilding() {
  const { registerHooks, stripTypeScriptTypes } = nodeModule;
  if (!registerHooks || !stripTypeScriptTypes) throw new Error(`이 Node(${process.version})는 타입이 든 코드를 바로 읽지 못합니다`);
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith(".") && context.parentURL) {
        const found = [specifier, `${specifier}.ts`, `${specifier}.js`, `${specifier}/index.ts`].map((path) => new URL(path, context.parentURL)).find(isFile);
        if (found) return { url: found.href, shortCircuit: true };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.endsWith(".ts")) return { format: "module", source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), "utf8"), { mode: "transform" }), shortCircuit: true };
      if (url.startsWith("file:") && url.endsWith(".js")) return { format: "module", source: readFileSync(fileURLToPath(url), "utf8"), shortCircuit: true };
      return next(url, context);
    },
  });
}

async function readCards(url) {
  try {
    return { worlds: Object.values(await import(url)).flatMap(cardsIn), problem: null };
  } catch (error) {
    return { worlds: [], problem: `코드를 읽지 못했습니다: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}` };
  }
}

const results = [];
try {
  readTypeScriptWithoutBuilding();
  for (const url of process.argv.slice(2)) results.push(await readCards(url));
} catch (error) {
  results.push(...process.argv.slice(2).map(() => ({ worlds: [], problem: error.message })));
}
process.stdout.write(JSON.stringify(results));
