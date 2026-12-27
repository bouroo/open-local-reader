#!/usr/bin/env bun
// Layer gate: parses the TypeScript import graph (not text matching) and
// reports every forbidden cross-layer import in src/** and functions/**.
// Run: bun scripts/check-layers.ts  (exit 1 on any violation, 0 when clean)
// `import ts from "typescript"` (default) works under bun; `import * as ts`
// resolves to a stub under bun when run from outside the repo root.
import ts from "typescript";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type Layer =
  | "components"
  | "hooks"
  | "services"
  | "plugins"
  | "prompts"
  | "utils"
  | "config"
  | "types"
  | "settingsContext"
  | "root"
  | "functions";

interface Violation {
  path: string;
  line: number;
  rule: string;
  spec: string;
}

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCAN_DIRS = ["src", "functions"] as const;
const TEST_RE = /\.(test|spec)\.[tj]sx?$/;
const D_TS_RE = /\.d\.ts$/;

// Map a repo-relative path to its layer. Extension-less specifiers
// (e.g. "@/plugins" -> src/plugins/index.ts) resolve by directory/name.
function layerOf(rel: string): Layer | null {
  const noExt = rel.replace(/\.(tsx?|jsx?|mts|cts|json|css)$/, "");
  if (noExt === "src/components" || noExt.startsWith("src/components/"))
    return "components";
  if (noExt === "src/hooks" || noExt.startsWith("src/hooks/")) return "hooks";
  if (noExt === "src/services" || noExt.startsWith("src/services/"))
    return "services";
  if (noExt === "src/plugins" || noExt.startsWith("src/plugins/"))
    return "plugins";
  if (noExt === "src/prompts" || noExt.startsWith("src/prompts/"))
    return "prompts";
  if (noExt === "src/utils" || noExt.startsWith("src/utils/")) return "utils";
  if (noExt === "src/config") return "config";
  if (noExt === "src/types") return "types";
  if (noExt === "src/settingsContext") return "settingsContext";
  if (noExt.startsWith("src/")) return "root";
  if (noExt.startsWith("functions/")) return "functions";
  return null;
}

// Forbidden target layers per source layer. services/components/hooks/root/
// settingsContext have no forbidden targets (driving -> usecase -> domain).
// config/types are handled specially: they import nothing internal.
const FORBIDDEN: Record<string, ReadonlySet<string>> = {
  utils: new Set(["services", "plugins", "components", "hooks", "prompts"]),
  plugins: new Set(["services", "components", "hooks", "prompts"]),
  prompts: new Set(["services", "plugins", "components", "hooks", "utils"]),
  functions: new Set([
    "components",
    "hooks",
    "services",
    "plugins",
    "prompts",
    "utils",
    "config",
    "types",
    "settingsContext",
    "root",
  ]),
};

// Resolve a module specifier to a repo-relative path, or null when the
// specifier is external (package, node builtin, CSS) or unresolvable.
function resolveSpecifier(fromRel: string, spec: string): string | null {
  if (spec.startsWith("@/")) return posix.normalize("src/" + spec.slice(2));
  if (spec.startsWith("./") || spec.startsWith("../")) {
    return posix.normalize(posix.join(posix.dirname(fromRel), spec));
  }
  return null;
}

function collectFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) collectFiles(full, out);
    else if (
      /\.[tj]sx?$/.test(entry) &&
      !TEST_RE.test(entry) &&
      !D_TS_RE.test(entry)
    )
      out.push(full);
  }
}

function scanFile(abs: string): Violation[] {
  const rel = posix.normalize(abs.slice(ROOT.length + 1));
  let text: string;
  try {
    text = readFileSync(abs, "utf8");
  } catch {
    return [];
  }
  const sourceFile = ts.createSourceFile(
    abs,
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  const source = layerOf(rel);
  if (!source) return [];
  const violations: Violation[] = [];

  const check = (spec: string, node: ts.Node): void => {
    const targetRel = resolveSpecifier(rel, spec);
    if (!targetRel) return;
    const target = layerOf(targetRel);
    if (!target) return;
    const forbidden =
      source === "config" || source === "types"
        ? true // shared contracts import nothing internal
        : (FORBIDDEN[source]?.has(target) ?? false);
    if (!forbidden) return;
    const line =
      sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line +
      1;
    violations.push({ path: rel, line, rule: `${source}->${target}`, spec });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      check(node.moduleSpecifier.text, node.moduleSpecifier);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      check(node.moduleSpecifier.text, node.moduleSpecifier);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      check(node.moduleReference.expression.text, node.moduleReference.expression);
    } else if (ts.isCallExpression(node)) {
      const arg = node.arguments[0];
      if (
        arg &&
        ts.isStringLiteral(arg) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require"))
      ) {
        check(arg.text, arg);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return violations;
}

const files: string[] = [];
for (const dir of SCAN_DIRS) collectFiles(resolve(ROOT, dir), files);
files.sort();

const violations = files
  .flatMap(scanFile)
  .sort(
    (a, b) =>
      a.path.localeCompare(b.path) || a.line - b.line || a.spec.localeCompare(b.spec),
  );

for (const v of violations)
  console.log(`${v.path}:${v.line} — ${v.rule} — ${JSON.stringify(v.spec)}`);
console.log(`check-layers: ${violations.length} violation(s)`);
process.exit(violations.length ? 1 : 0);
