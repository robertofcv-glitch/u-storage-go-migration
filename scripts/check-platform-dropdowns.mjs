import ts from "typescript";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../client/src");
const allowedBridge = path.join(root, "components/ui/platform-select.tsx");
const violations = [];
let bridges = 0;
async function scan(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) { await scan(file); continue; }
    if (!/\.[jt]sx?$/.test(file) || /\.test\./.test(file)) continue;
    const source = ts.createSourceFile(file, await readFile(file, "utf8"), ts.ScriptTarget.Latest, true,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    function visit(node) {
      if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && node.tagName.getText(source) === "select") {
        const attributes = node.attributes.properties.map(attribute => attribute.getText(source));
        if (file === allowedBridge && attributes.includes('data-platform-select-bridge=""') &&
          attributes.includes('aria-hidden="true"') && attributes.includes("tabIndex={-1}")) bridges++;
        else violations.push(`${path.relative(root, file)}: browser-native selector`);
      }
      if (ts.isCallExpression(node) && /(?:createElement|jsx|jsxs)$/.test(node.expression.getText(source)) &&
        node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === "select")
        violations.push(`${path.relative(root, file)}: indirect browser-native selector`);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
await scan(root);
if (bridges !== 1) violations.push(`Expected exactly one intentional form bridge, found ${bridges}`);
if (violations.length) {
  console.error(violations.join("\n")); process.exitCode = 1;
} else console.log("Dropdown audit passed: no application-owned native selectors; one private form bridge.");
