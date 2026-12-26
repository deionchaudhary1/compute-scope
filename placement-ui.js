"use strict";
const el = id => document.getElementById(id);
const format = n => Number(n.toFixed(2)).toLocaleString("en-US");
let report;
const policies = {first:"First fit", best:"Best fit", firstFill:"First fit + backfill", bestFill:"Best fit + backfill"};
for (const [id,label] of Object.entries(policies)) el("policy").add(new Option(label,id));
function draw(id, rows) {
  const body = el(id);
  body.replaceChildren();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().textContent = value;
  }
}
function schedule() {
  const rows = report.results[el("policy").value].rows;
  draw("schedule", rows.slice(0,100).map(r =>
    [r.job,r.host,r.type,format(r.start),format(r.end),format(r.wait),format(r.fragmented),r.aheadOf ?? "—"]));
  el("limit").textContent = rows.length > 100 ? "First 100 jobs shown. Export JSON for all jobs." : "";
}
function invalidate() {
  report = null;
  el("result").hidden = true;
  el("export").disabled = true;
  el("error").textContent = "";
}
function compare() {
  invalidate();
  try {
    const fleet = parsePlacement(el("hosts").value, ["type","gpus"]);
    const jobs = parsePlacement(el("jobs").value, ["submit","minutes","gpus","type"]);
    const first = placeJobs(jobs,fleet,"first"), best = placeJobs(jobs,fleet,"best");
    const firstFill = placeJobs(jobs,fleet,"first",true), bestFill = placeJobs(jobs,fleet,"best",true);
    report = {fleet,jobs,units:"minutes",results:{first,best,firstFill,bestFill}};
    el("pick").textContent = format(first.fragmented) + " min first fit · " + format(best.fragmented) + " min best fit";
    draw("comparison", Object.entries(report.results).map(([id,r]) => [
      policies[id],r.backfilled,format(r.fragmented),format(r.mean),format(r.p95),
      format(r.finish),format(100*r.utilization)+"%"
    ]));
    schedule();
    el("result").hidden = false;
    el("export").disabled = false;
  } catch(error) { el("error").textContent = error.message; }
}
el("export").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(report)], {type:"application/json"}));
  a.download = "placement.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href),1000);
};
el("policy").onchange = schedule;
el("run").onclick = compare;
el("hosts").oninput = el("jobs").oninput = invalidate;
el("reset").onclick = () => {
  for (const id of ["hosts","jobs"]) el(id).value = el(id).defaultValue;
  el("policy").value = "first";
  compare();
};
compare();
