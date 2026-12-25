"use strict";
// A job occupies GPUs on one host. Queue order and runtime stay constant
// between policies so only the choice of physical host changes.
function placeJobs(jobs, fleet, policy) {
  if (!["first", "best"].includes(policy)) throw Error("Unknown placement policy");
  const validCount = n => Number.isInteger(n) && n > 0 && n <= 4096;
  if (!Array.isArray(fleet) || !fleet.length || fleet.length > 256 ||
      fleet.some(n => !n || !validCount(n.gpus) || typeof n.type !== "string" ||
        !n.type.trim() || n.type === "*")) throw Error("Invalid fleet");
  if (!Array.isArray(jobs) || !jobs.length || jobs.length > 20000) throw Error("Use 1–20,000 jobs");
  const nodes = fleet.map(({type, gpus}, i) => ({id: i+1, type, free: gpus, gpus}));
  const active = [];
  // Binary min-heap, including exact ties in the same release event.
  function reserve(item) {
    let i = active.length;
    while (i) {
      const parent = (i-1) >> 1;
      if (active[parent].end <= item.end) break;
      active[i] = active[parent];
      i = parent;
    }
    active[i] = item;
  }
  function release() {
    const top = active[0], last = active.pop();
    top.host.free += top.gpus;
    if (!active.length) return;
    let i = 0;
    while (2*i+1 < active.length) {
      let child = 2*i+1;
      if (child+1 < active.length && active[child+1].end < active[child].end) child++;
      if (last.end <= active[child].end) break;
      active[i] = active[child];
      i = child;
    }
    active[i] = last;
  }
  const rows = [];
  let now = 0, finish = 0, work = 0, headBlocked = 0;
  for (const [i, job] of jobs.entries()) {
    if (!job || !validCount(job.gpus) || !Number.isFinite(job.submit) || job.submit < 0 ||
        job.submit > 1e10 || !(Number.isFinite(job.minutes) && job.minutes > 0 && job.minutes <= 525600) ||
        (i && job.submit < jobs[i-1].submit)) throw Error("Invalid job or arrival order at job " + (i+1));
    const compatible = nodes.filter(n => job.type === "*" || job.type === n.type);
    if (!compatible.some(n => n.gpus >= job.gpus))
      throw Error("Job " + (i+1) + " cannot fit on any compatible host.");
    now = Math.max(now, job.submit);
    let fragmented = 0;
    while (true) {
      while (active.length && active[0].end <= now) {
        release();
      }
      let chosen;
      for (const n of compatible) {
        if (n.free < job.gpus) continue;
        if (!chosen || n.free < chosen.free) chosen = n;
        if (policy === "first") break;
      }
      if (chosen) {
        chosen.free -= job.gpus;
        const end = now + job.minutes;
        if (!(end > now)) throw Error("Job duration below clock precision");
        reserve({host:chosen, gpus:job.gpus, end});
        finish = Math.max(finish, end);
        work += job.gpus * job.minutes;
        rows.push({job:i+1, host:chosen.id, type:chosen.type, start:now, end,
                   wait:now-job.submit, fragmented});
        break;
      }
      // Count only time at the head with enough compatible free GPUs in
      // aggregate, never the time a later job spends behind the head.
      const wake = active[0].end;
      if (compatible.reduce((s,n) => s+n.free, 0) >= job.gpus)
        fragmented += wake-now;
      headBlocked += wake-now;
      now = wake;
    }
  }
  const waits = rows.map(r => r.wait).sort((a,b)=>a-b);
  return {policy, finish, headBlocked, rows,
    fragmented: rows.reduce((s,r)=>s+r.fragmented,0),
    utilization: work / (finish * nodes.reduce((s,n)=>s+n.gpus,0)),
    mean: waits.reduce((s,w)=>s+w,0)/waits.length,
    p95: waits[Math.ceil(waits.length*0.95)-1]};
}
function parsePlacement(text, fields) {
  return text.trim().split(/\r?\n/).map((line,index) => {
    const parts = line.split(",").map(v => v.trim());
    if (parts.length !== fields.length || parts.some(v => !v))
      throw Error("Check " + fields.join(", ") + " on line " + (index+1));
    return Object.fromEntries(fields.map((key,i) => [key,key === "type" ? parts[i] : Number(parts[i])]));
  });
}
if (typeof module !== "undefined") module.exports = {placeJobs, parsePlacement};
