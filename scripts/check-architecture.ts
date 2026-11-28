import { readdir } from "node:fs/promises";
import { dirname, extname, relative, resolve, sep } from "node:path";
import ts from "typescript";

const root = process.cwd();
const configuration = ts.readConfigFile(
  resolve(root, "tsconfig.json"),
  ts.sys.readFile,
);
const options = ts.parseJsonConfigFileContent(
  configuration.config,
  ts.sys,
  root,
);
const program = ts.createProgram(options.fileNames, options.options);
const checker = program.getTypeChecker();
const errors: string[] = [];
const layers = new Set(["core", "extensions", "channels", "host"]);
async function filesIn(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const groups = await Promise.all(
    entries.map(async (entry) => {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) {
        return filesIn(path);
      }
      return extname(path) === ".ts" ? [path] : [];
    }),
  );
  return groups.flat();
}
function layerOf(path: string): string | undefined {
  const [layer] = relative(resolve(root, "src"), path).split(sep);
  return layer === undefined || layer === ".." ? undefined : layer;
}
function featureOf(path: string): string | undefined {
  const parts = relative(resolve(root, "src"), path).split(sep);
  if (parts[0] === ".." || parts.length < 3) {
    return undefined;
  }
  return `${parts[0]}/${parts[1]}`;
}
function nameOf(feature: string): string {
  return feature.slice(feature.indexOf("/") + 1);
}
function reportAt(file: ts.SourceFile, offset: number, message: string): void {
  const position = file.getLineAndCharacterOfPosition(offset);
  errors.push(
    `${relative(root, file.fileName)}:${position.line + 1}:${position.character + 1} ${message}`,
  );
}
function report(file: ts.SourceFile, node: ts.Node, message: string): void {
  reportAt(file, node.getStart(file), message);
}
const toolDirectives = [
  "@ts-expect-error",
  "@ts-ignore",
  "oxlint-disable",
  "eslint-disable",
];
function isToolDirective(comment: string): boolean {
  return (
    comment.startsWith("/// <reference") ||
    toolDirectives.some((directive) => comment.includes(directive))
  );
}
function commentsIn(file: ts.SourceFile): ts.CommentRange[] {
  const comments = new Map<number, ts.CommentRange>();
  function collect(node: ts.Node): void {
    if (ts.isJSDoc(node)) {
      return;
    }
    for (const range of [
      ...(ts.getLeadingCommentRanges(file.text, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(file.text, node.end) ?? []),
    ]) {
      comments.set(range.pos, range);
    }
    for (const child of node.getChildren(file)) {
      collect(child);
    }
  }
  collect(file);
  return [...comments.values()];
}

function hasModifier(node: ts.Node, modifier: ts.SyntaxKind): boolean {
  return (
    ts.canHaveModifiers(node) &&
    (ts.getModifiers(node)?.some((candidate) => candidate.kind === modifier) ??
      false)
  );
}
function isTypeOnlyImport(node: ts.ImportDeclaration): boolean {
  const clause = node.importClause;
  if (!clause) {
    return false;
  }
  if (clause.isTypeOnly) {
    return true;
  }
  return (
    !clause.name &&
    !!clause.namedBindings &&
    ts.isNamedImports(clause.namedBindings) &&
    clause.namedBindings.elements.every((element) => element.isTypeOnly)
  );
}
const agentToolsFile = resolve(root, "src/core/agent/tools.ts");
const agentToolNames = new Set<string>();
for (const statement of program.getSourceFile(agentToolsFile)?.statements ??
  []) {
  if (
    ts.isVariableStatement(statement) &&
    hasModifier(statement, ts.SyntaxKind.ExportKeyword)
  ) {
    for (const declaration of statement.declarationList.declarations) {
      if (
        declaration.initializer &&
        ts.isStringLiteral(declaration.initializer)
      ) {
        agentToolNames.add(declaration.initializer.text);
      }
    }
  }
}
const agentDirectory = resolve(root, "src/core/agent") + sep;
const coreForbiddenModules = new Set([
  "fs",
  "fs/promises",
  "node:fs",
  "node:fs/promises",
  "yaml",
]);
const compatibilityPattern =
  /legacy|backfill|deprecat|backward.?compat|no longer supported|predates?/i;
const ownerPattern = /\b(?:Kai|mjrmyr|kaimayer)\b/;
function literalTextOf(node: ts.Node): string | undefined {
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  ) {
    return node.text;
  }
  return undefined;
}
function textOf(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
    return node.text;
  }
  return literalTextOf(node);
}
const maximumFileLines = 800;
const oversizedFilesToSplit = new Set(["src/core/router/engine.ts"]);
function isForbiddenDynamicImport(node: ts.Node): boolean {
  return (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
    node.arguments[0] !== undefined &&
    ts.isStringLiteral(node.arguments[0]) &&
    coreForbiddenModules.has(node.arguments[0].text)
  );
}
const paths = [
  ...(await filesIn(resolve(root, "src"))),
  ...(await filesIn(resolve(root, "scripts"))),
  ...(await filesIn(resolve(root, "test"))),
];
function sourceFileFor(path: string): ts.SourceFile {
  const file = program.getSourceFile(path);
  if (!file) {
    throw new Error(`TypeScript configuration does not include ${path}`);
  }
  return file;
}
for (const path of paths) {
  const file = sourceFileFor(path);
  const owner = featureOf(path);
  const layer = layerOf(path);
  if (layer !== undefined && !layers.has(layer)) {
    report(
      file,
      file,
      `Place "src/${layer}" under src/core, src/extensions, src/channels or src/host.`,
    );
  }
  const unit = path.endsWith(".test.ts") && owner !== undefined;
  const mockedModules = new Set<string>();
  function collectMocks(node: ts.Node): void {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.expression.getText(file) === "vi" &&
      node.expression.name.text === "mock" &&
      node.arguments[0] &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      mockedModules.add(node.arguments[0].text);
    }
    ts.forEachChild(node, collectMocks);
  }
  collectMocks(file);
  for (const comment of commentsIn(file)) {
    if (!isToolDirective(file.text.slice(comment.pos, comment.end))) {
      reportAt(
        file,
        comment.pos,
        "Remove the comment; express intent in names and structure.",
      );
    }
  }
  const production = layer !== undefined && !path.endsWith(".test.ts");
  if (
    production &&
    !oversizedFilesToSplit.has(relative(root, path)) &&
    file.getLineAndCharacterOfPosition(file.end).line > maximumFileLines
  ) {
    report(file, file, "Split files over 800 lines into focused modules.");
  }
  function visit(node: ts.Node): void {
    const text = production ? textOf(node) : undefined;
    if (text !== undefined && compatibilityPattern.test(text)) {
      report(
        file,
        node,
        "Compatibility code is not wanted; breaking changes are fine.",
      );
    }
    const literal = production ? literalTextOf(node) : undefined;
    if (literal !== undefined && ownerPattern.test(literal)) {
      report(file, node, "Keep personal names and handles out of source.");
    }
    if (
      ts.isConditionalExpression(node) &&
      (ts.isConditionalExpression(node.whenTrue) ||
        ts.isConditionalExpression(node.whenFalse))
    ) {
      report(
        file,
        node,
        "Replace nested ternaries with a named operation and if/switch.",
      );
    }
    if (
      layer !== undefined &&
      !path.endsWith(".test.ts") &&
      !path.startsWith(agentDirectory) &&
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      agentToolNames.has(node.text)
    ) {
      report(
        file,
        node,
        `Use the AGENT name constants from core instead of the literal "${node.text}".`,
      );
    }
    if (path.endsWith(".test.ts")) {
      let member: ts.Symbol | undefined;
      if (ts.isPropertyAccessExpression(node)) {
        member = checker.getSymbolAtLocation(node.name);
      } else if (
        ts.isElementAccessExpression(node) &&
        ts.isStringLiteral(node.argumentExpression)
      ) {
        member = checker
          .getTypeAtLocation(node.expression)
          .getProperty(node.argumentExpression.text);
      } else if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "spyOn" &&
        node.arguments[0] &&
        node.arguments[1] &&
        ts.isStringLiteral(node.arguments[1])
      ) {
        member = checker
          .getTypeAtLocation(node.arguments[0])
          .getProperty(node.arguments[1].text);
      }
      if (
        member?.declarations?.some(
          (declaration) =>
            hasModifier(declaration, ts.SyntaxKind.PrivateKeyword) ||
            hasModifier(declaration, ts.SyntaxKind.ProtectedKeyword),
        )
      ) {
        report(
          file,
          node,
          "Test behavior through public APIs, not private implementation members.",
        );
      }
    }
    if (
      owner &&
      owner !== "core/application" &&
      layer !== "host" &&
      !path.endsWith(".test.ts") &&
      ts.isNewExpression(node)
    ) {
      const symbol = checker.getSymbolAtLocation(node.expression);
      const target =
        symbol && symbol.flags & ts.SymbolFlags.Alias
          ? checker.getAliasedSymbol(symbol)
          : symbol;
      const provider = target?.declarations
        ?.map((declaration) => featureOf(declaration.getSourceFile().fileName))
        .find((candidate) => candidate && candidate !== owner);
      if (provider) {
        report(
          file,
          node,
          "Application composition constructs other features; inject their consumer-owned capabilities.",
        );
      }
    }
    if (
      owner &&
      layer === "core" &&
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.moduleSpecifier.text.startsWith(".")
    ) {
      const provider = featureOf(
        resolve(dirname(path), node.moduleSpecifier.text),
      );
      if (provider && !provider.startsWith("core/")) {
        report(
          file,
          node,
          `Core feature "${nameOf(owner)}" cannot re-export "${provider}".`,
        );
      }
    }
    if (ts.isExportDeclaration(node) && !node.exportClause) {
      report(
        file,
        node,
        "List public exports explicitly; export * is forbidden.",
      );
    }
    if (
      ts.isAsExpression(node) &&
      !(
        ts.isTypeReferenceNode(node.type) &&
        node.type.typeName.getText(file) === "const"
      )
    ) {
      report(file, node, "Narrow unknown values instead of casting them.");
    }
    if (ts.isTypeAssertionExpression(node)) {
      report(
        file,
        node,
        "Type assertions are forbidden; validate at the boundary.",
      );
    }
    if (
      ts.isVariableStatement(node) &&
      node.declarationList.declarations.length > 1
    ) {
      report(file, node, "Use one variable declaration per statement.");
    }
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isBindingElement(node)) &&
      ts.isIdentifier(node.name) &&
      node.name.text.length === 1 &&
      !["_", "z"].includes(node.name.text)
    ) {
      report(file, node, "Use descriptive domain binding names.");
    }
    if (
      ts.isFunctionDeclaration(node) &&
      hasModifier(node, ts.SyntaxKind.ExportKeyword) &&
      !node.type
    ) {
      report(file, node, "Exported functions require an explicit return type.");
    }
    if (
      (ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node)) &&
      (ts.isClassDeclaration(node.parent) ||
        ts.isClassExpression(node.parent)) &&
      !hasModifier(node, ts.SyntaxKind.PrivateKeyword) &&
      !hasModifier(node, ts.SyntaxKind.ProtectedKeyword) &&
      !node.type
    ) {
      report(
        file,
        node,
        "Public class methods require an explicit return type.",
      );
    }
    if (
      layer === "core" &&
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier !== undefined &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          coreForbiddenModules.has(node.moduleSpecifier.text)
        : isForbiddenDynamicImport(node))
    ) {
      report(
        file,
        node,
        "Core cannot read files or definition formats; load them in an extension or the host.",
      );
    }
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const specifier = node.moduleSpecifier.text;
      const target = specifier.startsWith(".")
        ? resolve(dirname(path), specifier)
        : undefined;
      const targetOwner = target ? featureOf(target) : undefined;
      const targetLayer = target ? layerOf(target) : undefined;
      if (layer === "core" && targetLayer && targetLayer !== "core") {
        report(
          file,
          node,
          `Core feature "${nameOf(owner ?? "core/")}" cannot import "${targetOwner ?? targetLayer}"; compose it in src/host.`,
        );
      }
      if (layer === "extensions" && targetLayer === "host") {
        report(
          file,
          node,
          `Extension "${nameOf(owner ?? "extensions/")}" cannot import the host; the host composes extensions.`,
        );
      }
      if (layer === "extensions" && targetLayer === "channels") {
        report(
          file,
          node,
          `Extension "${nameOf(owner ?? "extensions/")}" cannot import channels; the host connects them.`,
        );
      }
      if (layer === "channels" && targetLayer === "extensions") {
        report(
          file,
          node,
          `Channel "${nameOf(owner ?? "channels/")}" cannot import extensions; the host supplies consumer-owned capabilities.`,
        );
      }
      if (layer === "channels" && targetLayer === "host") {
        report(
          file,
          node,
          `Channel "${nameOf(owner ?? "channels/")}" cannot import the host; the host composes channels.`,
        );
      }
      if (
        (layer === "extensions" || layer === "channels" || layer === "host") &&
        targetLayer === "core" &&
        target !== resolve(root, "src/core/application/index.ts")
      ) {
        report(
          file,
          node,
          "Import core only through src/core/application/index.ts.",
        );
      }
      if (
        targetOwner &&
        targetOwner !== owner &&
        !target?.endsWith(`${sep}index.ts`)
      ) {
        report(
          file,
          node,
          "Import another feature only through its index.ts API.",
        );
      }
      if (
        unit &&
        targetOwner &&
        !isTypeOnlyImport(node) &&
        !mockedModules.has(specifier) &&
        (targetOwner !== owner || !target?.endsWith(`${sep}index.ts`))
      ) {
        report(
          file,
          node,
          "Unit tests exercise their feature's public index.ts and mock other feature boundaries.",
        );
      }
      if (unit && /\/test\/integration\//.test(target ?? "")) {
        report(file, node, "Unit tests cannot depend on integration fixtures.");
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`Architecture checks passed (${paths.length} TypeScript files).`);
}
