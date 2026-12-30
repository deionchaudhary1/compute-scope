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
let activeRun;
function stopOutages(message = "") {
  activeRun?.worker?.terminate();
  clearTimeout(activeRun?.timer);
  activeRun = null;
  if (report) delete report.outages;
  el("outages").disabled = false;
  el("cancel").hidden = true;
  el("outageTable").hidden = true;
  el("progress").textContent = message;
}

function testOutages() {
  stopOutages();
  const policy = el("policy").value;
  const {jobs,fleet} = report;
  const base = report.results[policy];
  const run = activeRun = {rows:[]};
  const progress = () => {
    el("progress").textContent = policies[policy] + " · " + run.rows.length + " of " + fleet.length + " hosts tested";
  };
  el("outages").disabled = true;
  el("cancel").hidden = false;
  progress();
  function receive(row) {
    if (run !== activeRun) return;
    run.rows.push(row);
    progress();
    if (run.rows.length < fleet.length) return;
    const blocked = run.rows.filter(r => r.blocked).length;
    stopOutages(policies[policy] + " · " + blocked + " of " + fleet.length + " outages leave jobs without a compatible host.");
    report.outages = {policy,rows:run.rows};
    const signed = n => (n > 0 ? "+" : "") + format(n);
    draw("outageRows",run.rows.map(r => {
      const host = fleet[r.host-1];
      const label = "#" + r.host + " · " + host.gpus + " × " + host.type;
      if (r.blocked) return [label,r.blocked + " cannot fit (first job " + r.firstBlocked + ")","—","—","—","—"];
      return [label,"All fit",signed(r.p95Delta),signed(r.finishDelta),r.slower,
        r.worst ? "Job " + r.worst.job + " (" + signed(r.worst.delta) + ")" : "—"];
    }));
    el("outageTable").hidden = false;
  }
  // Local files may not start workers. Yield to the browser between host replays.
  function localReplay() {
    const scenarios = hostOutages(jobs,fleet,base);
    function step() {
      if (run !== activeRun) return;
      try {
        receive(scenarios.next().value);
        if (run === activeRun) run.timer = setTimeout(step,0);
      } catch (error) { stopOutages(error.message); }
    }
    run.timer = setTimeout(step,0);
  }
  if (location.protocol === "file:" || typeof Worker === "undefined") return localReplay();
  try {
    run.worker = new Worker("outage-worker.js");
    run.worker.onmessage = event => receive(event.data);
    run.worker.onerror = () => {
      if (run === activeRun) stopOutages("Outage simulation failed. Check the worker and retry.");
    };
    run.worker.postMessage({jobs,fleet,base});
  } catch {
    run.worker?.terminate();
    localReplay();
  }
}
el("outages").onclick = testOutages;
el("cancel").onclick = () => stopOutages("Test cancelled. No partial results exported.");
function invalidate() {
  stopOutages();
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
el("policy").onchange = () => { stopOutages(); schedule(); };
el("baseline").onchange = el("view").onchange = schedule;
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
