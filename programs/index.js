/**
 * programs/: what a model-free bot can run (DASH-221). Requiring this
 * registers the built-in programs.
 */
"use strict";

const { defineProgram, registerProgram, getProgram, listPrograms, checkProgramSettings, runProgram, answerOf, PROGRAM_TEXTS } = require("../lib/program");

registerProgram(require("./repoCheck"));

module.exports = { defineProgram, registerProgram, getProgram, listPrograms, checkProgramSettings, runProgram, answerOf, PROGRAM_TEXTS };
