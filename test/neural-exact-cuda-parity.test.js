'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {parity} = require('../scripts/cuda-exact/exact_parity');
test('NVIDIA CUDA production and bank trades match authoritative JavaScript', t => {
  const executable = path.join(__dirname, '../scripts/cuda-exact',
    process.platform === 'win32' ? 'hex_exact_cuda.exe' : 'hex_exact_cuda');
  if (!fs.existsSync(executable)) return t.skip('Build the NVIDIA CUDA runner first');
  assert.equal(parity({ backend: 'cuda', count: 500, executable }).cases, 500);
});
