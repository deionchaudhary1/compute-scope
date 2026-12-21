const { test } = require("node:test");
const assert = require("node:assert/strict");
const { dispatch, replay, backfill, compare, diagnostics } = require("./engine");
function trace(rows) {
  return rows.map(([submit, minutes, gpus]) => ({ submit, minutes, gpus }));
}

test("backfill protects a reservation and uses the exact remaining gap", () => {
  const jobs = trace([
    [0, 10, 2],
    [1, 4, 3],
    [2, 10, 1],
    [3, 7, 1],
  ]);
  assert.deepEqual(backfill(jobs, 3).waits, [0, 9, 12, 0]);
  assert.deepEqual(backfill(jobs, 3, 0).waits, replay(jobs, 3).waits);
  assert.equal(backfill(jobs, 2), null);
});
test("neither delayed overflow nor oversize queues qualify", () => {
  const a = {
    current: 1,
    extra: 1,
    startup: 3,
    price: 40,
    rate: 3,
    energy: 1,
    repeats: 1,
    target: 2,
  };
  const r = compare(trace([[0, 60, 3]]), a);
  assert.equal(r.winner, undefined);
  assert.equal(r.options.at(-1).cost, 9);
  assert.equal(r.options.at(-1).p95, 3);
});
test("error metrics exclude jobs without recorded starts", () => {
  assert.deepEqual(
    diagnostics(
      [{ observed: 1 }, { observed: null }, { observed: 5 }],
      [0, 200, 2],
    ),
    { count: 2, observedP95: 5, predictedP95: 2, mae: 2, zeroMae: 3, bias: -2 },
  );
});
test("seeded schedules respect arrival, capacity and GPU-time conservation", () => {
  let seed = 104729;
  function rand(n) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed % n;
  }
  for (let trial = 0; trial < 100; trial++) {
    const cap = 1 + rand(14);
    let time = 0;
    const jobs = trace(
      Array.from({ length: 100 }, () => [
        (time += rand(4)),
        1 + rand(25),
        1 + rand(cap),
      ]),
    );
    assert.deepEqual(backfill(jobs, cap, 0).waits, replay(jobs, cap).waits);
    for (const policy of ["backfill", "fit", "shortest", "learned"]) {
      const r = dispatch(jobs, cap, policy);
      const events = [];
      jobs.forEach((j, i) => {
        assert.ok(r.waits[i] >= 0);
        const start = j.submit + r.waits[i];
        events.push([start, j.gpus], [start + j.minutes, -j.gpus]);
      });
      let used = 0;
      for (const [, delta] of events.sort(([a, x], [b, y]) => a - b || x - y)) {
        used += delta;
        assert.ok(used >= 0 && used <= cap);
      }
      assert.equal(used, 0);
      assert.equal(
        Math.round(r.hours * 60),
        jobs.reduce((s, j) => s + j.gpus * j.minutes, 0),
      );
    }
  }
});

test("dispatch honors arrivals, stable ties, oversize rejection and bounded overtaking", () => {
  const jobs = trace([[0, 10, 1], [0, 1, 1], [0, 1, 1], [1, 1, 1]]);
  assert.deepEqual(dispatch(jobs, 1, "shortest", 2).waits, [2, 0, 1, 11]);
  for (const policy of ["fit", "shortest", "learned"]) {
    assert.equal(dispatch(jobs, 0, policy), null);
    assert.deepEqual(dispatch(jobs, 1, policy, 0).waits, replay(jobs, 1).waits);
    assert.deepEqual(dispatch(trace([[0, 4, 1], [1, 1, 1]]), 1, policy).waits, [0, 3]);
  }
  assert.throws(() => dispatch(jobs, 2, "unknown"));
});

test("learned dispatch only sees completed runtimes and never recorded waits", () => {
  // Cold start is FIFO among jobs that fit. One-GPU jobs lasted 8,
  // two-GPU jobs lasted 2. Once both complete, prefer the two-GPU class.
  const jobs = trace([[0, 8, 1], [0, 2, 2], [10, 1, 1], [10, 40, 2]]);
  assert.deepEqual(dispatch(jobs, 2, "learned").waits, [0, 8, 40, 0]);
  assert.deepEqual(dispatch(jobs.map(j => ({...j, observed: 900})), 2, "learned").waits, [0, 8, 40, 0]);
  assert.deepEqual(dispatch(jobs, 2, "fit").waits, [0, 8, 0, 1]);
  // A still-running 3-GPU job must not change the tie between unseen classes.
  const running = trace([[0, 100, 3], [1, 5, 1], [1, 1, 2]]);
  assert.deepEqual(dispatch(running, 5, "learned").waits, [0, 0, 5]);
});
