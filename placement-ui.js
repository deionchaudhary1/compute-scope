"use strict";
const el = id => document.getElementById(id);
const format = n => Number(n.toFixed(2)).toLocaleString("en-US");
let report;
const policies = {first:"First fit", best:"Best fit", firstFill:"First fit + backfill", bestFill:"Best fit + backfill"};
for (const [id,label] of Object.entries(policies)) {
  for (const field of ["policy","baseline"]) el(field).add(new Option(label,id));
}
el("policy").value = "firstFill";
function draw(id, rows) {
  const body = el(id);
  body.replaceChildren();
  for (const values of rows) {
    const row = body.insertRow();
    for (const value of values) row.insertCell().textContent = value;
  }
}
function schedule() {
  if (!report) return;
  const policy = el("policy").value, baseline = el("baseline").value;
  const rows = report.results[policy].rows;
  const pair = compareWaits(report.results[baseline].rows, rows);
  report.comparison = {baseline, policy, ...pair};
  const worst = pair.worst ? " Largest delay: job " + pair.worst.job + " (+" + format(pair.worst.delta) + " min)." : "";
  el("effects").textContent = pair.faster + " faster · " + pair.unchanged + " unchanged · " +
    pair.slower + " slower. " + format(pair.saved) + " job-minutes saved, " + format(pair.added) + " added." + worst;
  const view = el("view").value;
  const visible = view === "all" ? pair.changes : pair.changes
    .filter(c => view === "delays" ? c.delta > 0 : c.delta < 0)
    .sort((a,b) => Math.abs(b.delta) - Math.abs(a.delta));
  draw("schedule", visible.slice(0,100).map(c => {
    const r = rows[c.job-1];
    return [r.job,r.host,r.type,format(r.start),format(r.end),format(c.before),format(c.after),
      (c.delta > 0 ? "+" : "") + format(c.delta),format(r.fragmented),r.aheadOf ?? "—"];
  }));
  el("limit").textContent = !visible.length ? "No jobs match this filter." :
    visible.length > 100 ? "Showing 100 of " + visible.length + " matching jobs. Export JSON for all jobs." : "";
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
el("policy").onchange = el("baseline").onchange = el("view").onchange = schedule;
el("run").onclick = compare;
el("hosts").oninput = el("jobs").oninput = invalidate;
el("reset").onclick = () => {
  for (const id of ["hosts","jobs"]) el(id).value = el(id).defaultValue;
  el("baseline").value = "first";
  el("policy").value = "firstFill";
  el("view").value = "all";
  compare();
};
el("tradeoff").onclick = () => {
  el("hosts").value = "H100,4\nA100,4";
  el("jobs").value = "0,10,4,H100\n0,9,1,A100\n1,5,4,H100\n2,1,4,A100\n3,11,3,A100";
  el("baseline").value = "first";
  el("policy").value = "firstFill";
  el("view").value = "delays";
  compare();
};
compare();
