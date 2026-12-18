import { globSync, readFileSync } from "node:fs";

import { parseSync } from "@swc/core";

const features = new Set([
  "api",
  "data",
  "messaging",
  "resilience",
  "telemetry",
  "runtime",
  "security",
  "testing",
]);
const tags = new Set(["unit", "integration", "e2e", "contract", "property", "smoke", "chaos"]);
const files = globSync([
  "apps/*/src/**/*.spec.ts",
  "packages/*/src/**/*.spec.ts",
  "e2e/tests/**/*.spec.ts",
]).toSorted();
const problems = [];
const ids = new Map();
let testCount = 0;

const rootName = (callee) => {
  if (callee.type === "Identifier") return callee.value;
  if (callee.type === "MemberExpression") return rootName(callee.object);
  if (callee.type === "CallExpression") return rootName(callee.callee);
  return "";
};

const callbackOf = (call) =>
  [...call.arguments]
    .toReversed()
    .map((argument) => argument.expression)
    .find((expression) =>
      ["ArrowFunctionExpression", "FunctionExpression"].includes(expression?.type),
    );

const isPlaywrightSuite = (call) => {
  let callee = call.callee;
  if (callee.type === "CallExpression") callee = callee.callee;
  return (
    callee.type === "MemberExpression" &&
    rootName(callee.object) === "test" &&
    callee.property.type === "Identifier" &&
    ["describe", "use"].includes(callee.property.value)
  );
};

const walk = (node, visit) => {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) walk(item, visit);
    } else if (value && typeof value === "object" && value.type) {
      walk(value, visit);
    }
  }
};

const callName = (statement) => {
  if (statement?.type !== "ExpressionStatement") return "";
  const expression =
    statement.expression.type === "AwaitExpression"
      ? statement.expression.argument
      : statement.expression;
  return expression.type === "CallExpression" ? rootName(expression.callee) : "";
};

const awaitedCall = (statement, name) => {
  if (callName(statement) !== name) return undefined;
  const expression = statement.expression;
  return expression.type === "AwaitExpression" ? expression.argument : undefined;
};

function checkFile(file) {
  const text = readFileSync(file, "utf8");
  const bytes = Buffer.from(text);
  const at = (span) => {
    const line = bytes
      .subarray(0, span.start - 1)
      .toString()
      .split("\n").length;
    return `${file}:${line}`;
  };
  const ast = parseSync(text, { syntax: "typescript" });
  const e2e = file.startsWith("e2e/");
  let individualChaos = false;
  let suiteChaos = false;

  let codeSeen = false;
  for (const statement of ast.body) {
    if (statement.type === "ImportDeclaration") {
      if (codeSeen) problems.push(`${at(statement.span)}: imports must precede executable code`);
      continue;
    }
    if (statement.type === "EmptyStatement") continue;
    codeSeen = true;
    if (
      statement.type === "ExpressionStatement" &&
      statement.expression.type === "CallExpression" &&
      rootName(statement.expression.callee) === "meta"
    ) {
      problems.push(`${at(statement.span)}: meta() belongs inside its top-level describe`);
    }
  }

  if (!e2e) {
    const suites = ast.body.filter(
      (statement) =>
        statement.type === "ExpressionStatement" &&
        statement.expression.type === "CallExpression" &&
        rootName(statement.expression.callee) === "describe",
    );
    let metaCount = 0;
    walk(ast, (node) => {
      if (node.type === "CallExpression" && rootName(node.callee) === "meta") metaCount++;
    });
    if (metaCount !== suites.length) {
      problems.push(
        `${file}: expected one meta() per top-level suite, got ${metaCount} for ${suites.length}`,
      );
    }

    for (const suite of suites) {
      const callback = callbackOf(suite.expression);
      const body = callback?.body;
      if (body?.type !== "FunctionBody") {
        problems.push(`${at(suite.span)}: suite needs a block body with meta()`);
        continue;
      }
      const calls = body.stmts.filter((statement) => callName(statement) === "meta");
      if (calls.length !== 1) {
        problems.push(`${at(suite.span)}: expected exactly one direct meta(), got ${calls.length}`);
        continue;
      }
      const object = calls[0].expression.arguments[0]?.expression;
      if (object?.type !== "ObjectExpression") {
        problems.push(`${at(calls[0].span)}: meta() needs a literal object`);
        continue;
      }
      const properties = new Map(
        object.properties.map((property) => [property.key?.value, property.value]),
      );
      const feature = properties.get("feature")?.value;
      if (!features.has(feature)) problems.push(`${at(calls[0].span)}: unknown Feature ${feature}`);
      const layer = file.endsWith(".integration.spec.ts") ? "integration" : "unit";
      const tagList =
        properties.get("tags")?.elements?.map((element) => element.expression.value) ?? [];
      if (!tagList.includes(layer)) problems.push(`${at(calls[0].span)}: missing ${layer} tag`);
      for (const tag of tagList) {
        if (!tags.has(tag)) problems.push(`${at(calls[0].span)}: unknown Tag ${tag}`);
      }
      suiteChaos ||= tagList.includes("chaos");
    }
  }

  walk(ast, (node) => {
    if (node.type === "CallExpression" && rootName(node.callee) === "testTags") {
      for (const argument of node.arguments) {
        const tag = argument.expression.value;
        if (!tags.has(tag)) problems.push(`${at(node.span)}: unknown Tag ${tag}`);
        individualChaos ||= tag === "chaos";
      }
    }
    if (
      node.type !== "CallExpression" ||
      !["it", "test"].includes(rootName(node.callee)) ||
      isPlaywrightSuite(node)
    ) {
      return;
    }
    const callback = callbackOf(node);
    if (!callback) return;
    testCount++;
    if (callback.body.type !== "FunctionBody") {
      problems.push(`${at(node.span)}: test needs a block body beginning with testCase()`);
      return;
    }
    const statements = callback.body.stmts;
    const caseIndex = e2e && callName(statements[0]) === "meta" ? 1 : 0;
    const testCase = awaitedCall(statements[caseIndex], "testCase");
    if (!testCase) {
      problems.push(`${at(node.span)}: test must begin with awaited testCase()`);
      return;
    }
    const id = testCase.arguments[0]?.expression;
    if (id?.type !== "StringLiteral" || !/^NB-\d+$/u.test(id.value)) {
      problems.push(`${at(node.span)}: testCase() needs a literal NB-<number> id`);
      return;
    }
    if (ids.has(id.value)) {
      problems.push(`${at(node.span)}: duplicate ${id.value}, first used at ${ids.get(id.value)}`);
    } else {
      ids.set(id.value, at(node.span));
    }
    const story = testCase.arguments[1]?.expression;
    if (story && (story.type !== "StringLiteral" || story.value.trim() === "")) {
      problems.push(`${at(node.span)}: Story must be a non-empty string literal`);
    }
  });

  if (individualChaos && suiteChaos) {
    problems.push(`${file}: use either suite-level or individual chaos tags, not both`);
  }
}

for (const file of files) checkFile(file);

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.log(
    `Test metadata: ${testCount} tests, ${ids.size} unique case ids, ${files.length} files`,
  );
}
