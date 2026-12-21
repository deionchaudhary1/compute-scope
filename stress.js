"use strict";
// Exercise the engine independently of browser upload and rendering limits.
const assert = require("node:assert/strict");
const { dispatch } = require("./engine");
const count = Number(process.argv[2] ?? 1000000);
if (!Number.isSafeInteger(count) || count < 1 || count > 1000000)
  throw Error("Use a job count from 1 to 1000000");
let seed = 104729, submit = 0, work = 0;
function random(n) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return Math.floor(seed / 2 ** 32 * n);
}
const jobs = Array.from({length: count}, () => {
  const minutes = 1 + random(60), gpus = 2 ** random(4);
  work += minutes * gpus;
  return {submit: submit += random(5), minutes, gpus};
});
for (const policy of ["fifo", "backfill", "fit", "shortest", "learned"]) {
  const before = performance.now();
  const result = dispatch(jobs, 64, policy);
  const elapsed = performance.now() - before;
  assert.equal(result.waits.length, count);
  assert.equal(Math.round(result.hours * 60), work);
  assert.ok(result.utilization <= 1 + 1e-10);
  let total = 0, max = 0;
  for (const wait of result.waits) {
    assert.ok(Number.isFinite(wait) && wait >= 0);
    total += wait;
    max = Math.max(wait, max);
  }
  console.log(JSON.stringify({policy, count, elapsedMs: Math.round(elapsed),
    meanWait: total / count, maxWait: max, utilization: result.utilization}));
}
