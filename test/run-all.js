"use strict";
// Runs every test/*.test.js in a separate Node process and reports a summary.
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const dir = __dirname;
const files = fs.readdirSync(dir)
  .filter((f) => f.endsWith(".test.js"))
  .sort();

const failed = [];
for (const file of files) {
  process.stdout.write(`\n=== ${file} ===\n`);
  const r = spawnSync(process.execPath, [path.join(dir, file)], {
    stdio: "inherit",
    env: process.env,
  });
  if (r.status !== 0) failed.push(file);
}

console.log("\n=== summary ===");
for (const file of files) {
  console.log(`${failed.includes(file) ? "FAIL" : "PASS"}  ${file}`);
}
if (failed.length) {
  console.error(`\n${failed.length} test file(s) failed`);
  process.exit(1);
}
console.log(`\nAll ${files.length} test files passed.`);
