const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parse, replay, compare } = require("./engine");
const jobs = parse("submit,minutes,gpus,start\n0,30,2,0\n5,10,1,30\n6,5,2,40");
test("FIFO waits, utilization and simultaneous releases", () => {
  const r = replay(jobs, 2);
  assert.deepEqual(r.waits, [0, 25, 34]);
  assert.equal(r.finish, 45);
  assert.ok(Math.abs(r.utilization - 80 / 90) < 1e-12);
  assert.deepEqual(replay(jobs, 3).waits, [0, 0, 24]);
  assert.equal(replay(jobs, 1), null);
});
test("rent only whole jobs and price repeated traces", () => {
  const r = compare(jobs, {
    current: 2,
    extra: 3,
    price: 300,
    target: 1,
    rate: 2,
    energy: 0,
    repeats: 3,
  });
  assert.equal(r.winner.label, "Rent overflow");
  assert.equal(r.winner.cost, 2);
  assert.equal(r.options[0].mae, 0);
});
test("reject malformed data and parse Slurm", () => {
  assert.throws(() => parse("submit,minutes,gpus\n,1,2"));
  assert.throws(() => parse("submit,minutes,gpus\n0,3,0"));
  const [j] = parse(
    "Submit|Start|ElapsedRaw|AllocGRES\n2026-01-01T10:00:00|2026-01-01T10:03:00|120|gpu:a100:2",
  );
  assert.deepEqual(j, { submit: 0, minutes: 2, observed: 3, gpus: 2 });
  const trace = parse(
    "Submit|Start|ElapsedRaw|AllocTRES\n2026-01-01T10:00:00|2026-01-01T10:03:00|120|cpu=1,gres/gpu=2,mem=128G",
  );
  assert.deepEqual(trace, [j]);
});
