import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

test("commercial review button translations contain at most three words", () => {
  for (const name of ["ReviewContactPropagation", "AdminCommercialLifecycle", "FinalQuoteReview"]) {
    const path = `client/src/components/quote/${name}.tsx`;
    const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const checkExpression = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && ["t", "tr", "tx"].includes(node.expression.text)) {
        for (const argument of node.arguments) {
          if (!ts.isStringLiteral(argument)) continue;
          assert.ok(argument.text.trim().split(/\s+/).length <= 3,
            `${name}: button label exceeds three words: ${argument.text}`);
        }
      }
      ts.forEachChild(node, checkExpression);
    };
    const visit = (node: ts.Node) => {
      if (ts.isJsxElement(node) && node.openingElement.tagName.getText(source) === "Button") {
        // Check visible copy, not longer accessibility labels or explanations.
        for (const child of node.children) {
          if (ts.isJsxExpression(child) && child.expression) checkExpression(child.expression);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
});
