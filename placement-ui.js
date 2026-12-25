"use strict";
const el = id => document.getElementById(id);
const format = n => Number(n.toFixed(2)).toLocaleString("en-US");
let report;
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
    [r.job,r.host,r.type,format(r.start),format(r.end),format(r.wait),format(r.fragmented)]));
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
    report = {fleet,jobs,units:"minutes",order:"FIFO",results:{first,best}};
    el("pick").textContent = format(first.fragmented) + " min first fit · " + format(best.fragmented) + " min best fit";
    draw("comparison", [first,best].map(r => [
      r.policy === "first" ? "First fit" : "Best fit",format(r.mean),format(r.p95),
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
  compare();
};
compare();
