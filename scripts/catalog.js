#!/usr/bin/env node
/**
 * Writes programs/catalog.json: every program's plain-language metadata (no
 * code), for an app that can't load the programs themselves (Dash's
 * renderer). test/programs.test.js fails when it's out of date.
 */
"use strict";

const fs = require("fs");
const path = require("path");
const { listPrograms } = require("../programs");

const file = path.join(__dirname, "..", "programs", "catalog.json");
const text = `${JSON.stringify(listPrograms(), null, 2)}\n`;
if (process.argv.includes("--check")) {
  const now = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (now !== text) {
    console.error("programs/catalog.json is out of date: run node scripts/catalog.js");
    process.exit(1);
  }
} else fs.writeFileSync(file, text);
