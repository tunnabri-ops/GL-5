#!/usr/bin/env node
'use strict';
const { main } = require('../src/cli');

main(process.argv.slice(2)).catch((err) => {
  console.error(`gl-5: ${err.message}`);
  process.exitCode = 1;
});
