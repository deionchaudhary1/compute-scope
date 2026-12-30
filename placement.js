"use strict";
// Host selection and admission order are independent controls.
function placeJobs(jobs, fleet, policy, backfill = false) {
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
  const rows = new Array(jobs.length);
  const accepts = (host, job) => job.type === "*" || job.type === host.type;
  const canEverFit = (host, job) => accepts(host, job) && host.gpus >= job.gpus;
  const lookahead = backfill ? 32 : 0;
  let backfilled = 0;
  let now = 0, finish = 0, work = 0, headBlocked = 0;
  for (const [i, job] of jobs.entries()) {
    if (!job || !validCount(job.gpus) || !Number.isFinite(job.submit) || job.submit < 0 ||
        job.submit > 1e10 || !(Number.isFinite(job.minutes) && job.minutes > 0 && job.minutes <= 525600) ||
        (i && job.submit < jobs[i-1].submit)) throw Error("Invalid job or arrival order at job " + (i+1));
    if (!nodes.some(n => canEverFit(n, job)))
      throw Error("Job " + (i+1) + " cannot fit on any compatible host.");
  }

  function choose(job, blocked = null, releaseAt = 0) {
    let chosen;
    for (const n of nodes) {
      if (n.free < job.gpus || !accepts(n, job)) continue;
      // Only borrow head-compatible capacity until the next completion.
      if (blocked && canEverFit(n, blocked) && now + job.minutes > releaseAt) continue;
      if (policy === "first") return n;
      if (!chosen || n.free < chosen.free) chosen = n;
    }
    return chosen;
  }

  function start(i, host, fragmented, aheadOf = null) {
    const job = jobs[i], end = now + job.minutes;
    if (!(end > now)) throw Error("Job duration below clock precision");
    host.free -= job.gpus;
    reserve({host, gpus:job.gpus, end});
    finish = Math.max(finish, end);
    work += job.gpus * job.minutes;
    rows[i] = {job:i+1, host:host.id, type:host.type, start:now, end,
               wait:now-job.submit, fragmented, aheadOf};
    if (aheadOf !== null) backfilled++;
  }

  for (const [i, job] of jobs.entries()) {
    if (rows[i]) continue;
    now = Math.max(now, job.submit);
    let fragmented = 0;
    while (true) {
      while (active.length && active[0].end <= now) release();
      const chosen = choose(job);
      if (chosen) {
        start(i, chosen, fragmented);
        break;
      }
      // No running job can release capacity before this time. All candidates
      // in this pass use the same bound, including ties at the release.
      const releaseAt = active[0].end;
      let arrival = Infinity;
      for (let j = i+1; j < jobs.length && j <= i+lookahead; j++) {
        if (rows[j]) continue;
        if (jobs[j].submit > now) {
          arrival = jobs[j].submit;
          break;
        }
        const host = choose(jobs[j], job, releaseAt);
        if (host) start(j, host, 0, i+1);
      }
      const wake = Math.min(active[0].end, arrival);
      const free = nodes.reduce((sum,n) => sum + (accepts(n, job) ? n.free : 0), 0);
      if (free >= job.gpus) fragmented += wake-now;
      headBlocked += wake-now;
      now = wake;
    }
  }
  const waits = rows.map(r => r.wait).sort((a,b)=>a-b);
  return {policy, order:backfill ? "backfill" : "FIFO", lookahead, backfilled, finish, headBlocked, rows,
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
// Both simulations retain the original row number even if arrivals are tied.
function compareWaits(before, after) {
  if (!before.length || before.length !== after.length) throw Error("Schedules must cover the same jobs");
  let faster = 0, slower = 0, worst = null, saved = 0, added = 0;
  const changes = before.map((row, i) => {
    const next = after[i];
    if (row.job !== i+1 || next.job !== row.job || !Number.isFinite(row.wait) || !Number.isFinite(next.wait))
      throw Error("Expected finite waits in input order");
    const delta = next.wait - row.wait;
    const change = {job:row.job, before:row.wait, after:next.wait, delta};
    if (delta > 0) {
      slower++;
      added += delta;
      if (!worst || delta > worst.delta) worst = change;
    } else if (delta < 0) {
      faster++;
      saved -= delta;
    }
    return change;
  });
  return {faster, slower, unchanged:before.length-faster-slower, worst, saved, added, changes};
}
// Replay the selected, already validated schedule with each host absent from time zero.
function* hostOutages(jobs, fleet, base) {
  let previous;
  for (const [i, host] of fleet.entries()) {
    // Removing either of two consecutive identical hosts leaves the same ordered fleet.
    // Non-adjacent duplicates can change tie breaking and must be simulated separately.
    if (i && host.type === fleet[i-1].type && host.gpus === fleet[i-1].gpus) {
      yield {...previous, host:i+1};
      continue;
    }
    const remaining = fleet.filter((_,j) => j !== i);
    const largest = new Map();
    for (const node of remaining) {
      for (const key of [node.type,"*"])
        largest.set(key,Math.max(largest.get(key) || 0,node.gpus));
    }
    const row = {host:i+1,blocked:0,firstBlocked:null};
    for (const [j,job] of jobs.entries()) {
      if (job.gpus > (largest.get(job.type) || 0)) {
        row.blocked++;
        row.firstBlocked ??= j+1;
      }
    }
    if (!row.blocked) {
      const replay = placeJobs(jobs,remaining,base.policy,base.order === "backfill");
      const {slower,worst} = compareWaits(base.rows,replay.rows);
      Object.assign(row,{p95:replay.p95,p95Delta:replay.p95-base.p95,
        finish:replay.finish,finishDelta:replay.finish-base.finish,slower,worst});
    }
    previous = row;
    yield row;
  }
}
if (typeof module !== "undefined") module.exports = {placeJobs, parsePlacement, compareWaits, hostOutages};
