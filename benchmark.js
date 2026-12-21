"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { dispatch, diagnostics, percentile } = require("./engine");
const demoPath = path.join(__dirname, "helios-data.js");
function inputs() {
  if (process.argv.includes("--archive") || process.argv.includes("--write"))
    return JSON.parse(
      fs.readFileSync(path.join(__dirname, "local/venus.json")),
    );
  // Parse the JSON payload as data without evaluating the browser script.
  const packed = fs.readFileSync(demoPath, "utf8").split("const Helios=")[1];
  const { summary, clusters } = JSON.parse(packed.trim().slice(0, -1));
  return {
    clusters,
    cutoff: 92 * 86400,
    archive_sha256: summary.sha256,
    excluded: summary.excluded,
  };
}
const data = inputs();
const methods = ["fifo", "backfill", "fit", "shortest", "learned"];
const all = [], pred = Object.fromEntries(methods.map(key => [key, []]));
function score(jobs, waits) {
  return { ...diagnostics(jobs, waits), predictedP99: percentile(waits, 0.99),
    maxWait: percentile(waits, 1) };
}
let volume = 0;
const rows = [];
for (const { vc, capacity, jobs } of data.clusters) {
  // Integer seconds maintain exact boundaries. Convert to minutes only when scoring.
  const trace = jobs.map(([submit, minutes, gpus, wait]) => ({
    submit,
    minutes,
    gpus,
    observed: wait / 60,
  }));
  const start = trace.findIndex((j) => j.submit >= data.cutoff);
  if (start < 0) throw Error("Missing August jobs");
  const test = trace.slice(start);
  all.push(...test);
  volume += trace.length;
  const row = { vc, capacity, total: trace.length };
  for (const key of methods) {
    const result = dispatch(trace, capacity, key);
    const waits = result.waits.slice(start).map((w) => w / 60);
    row[key] = score(test, waits);
    pred[key].push(...waits);
  }
  rows.push(row);
}
const comparison = {};
for (const key of Object.keys(pred))
  comparison[key] = score(all, pred[key]);
const summary = {
  source: "https://github.com/S-Lab-System-Group/HeliosData",
  sha256: data.archive_sha256,
  period: "May–August 2020 (August submissions scored)",
  units: "minutes",
  excluded: data.excluded,
  jobs: volume,
  comparison,
  rows,
};
const output = JSON.stringify(summary, null, 2) + "\n";
const file = path.join(__dirname, "results.json");
const demo =
  "// Adapted from SenseTime HeliosData, CC BY 4.0. See DATA.md for attribution and changes.\nconst Helios=" +
  JSON.stringify({ summary, clusters: data.clusters }) +
  ";\n";
if (process.argv.includes("--write")) {
  fs.writeFileSync(file, output);
  fs.writeFileSync(demoPath, demo);
} else {
  const assert = require("node:assert/strict");
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), summary);
  assert.equal(fs.readFileSync(demoPath, "utf8"), demo);
}
console.table(
  rows.map((r) => ({
    vc: r.vc,
    jobs: r.total,
    n: r.fifo.count,
    observed: r.fifo.observedP95,
    fifo: r.fifo.predictedP95,
    backfill: r.backfill.predictedP95,
  })),
);
console.log(volume, comparison);
