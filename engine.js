"use strict";
const Engine = (() => {
  function parse(raw) {
    const lines = raw.trim().split(/\r?\n/);
    const delim = lines[0].includes("|") ? "|" : ",";
    const fields = lines
      .shift()
      .toLowerCase()
      .split(delim)
      .map((s) => s.trim());
    const slurm = fields.includes("elapsedraw");
    const jobs = [];
    if (!lines.length || lines.length > 20000)
      throw Error("Provide between 1 and 20,000 job rows.");
    for (let i = 0; i < lines.length; i++) {
      const values = lines[i].split(delim).map((s) => s.trim());
      const row = Object.fromEntries(fields.map((f, j) => [f, values[j]]));
      const time = (s) => (slurm ? Date.parse(s) / 60000 : s ? Number(s) : NaN);
      const submit = time(row.submit);
      const start = row.start ? time(row.start) : null;
      const minutes = slurm ? Number(row.elapsedraw) / 60 : Number(row.minutes);
      const gpus = Number(
        slurm
          ? (row.alloctres?.match(/(?:^|,)gres\/gpu=(\d+)(?:,|$)/)?.[1] ??
              row.allocgres?.match(/^gpu:(?:[^:,]+:)?(\d+)$/)?.[1])
          : row.gpus,
      );
      if (
        values.length !== fields.length ||
        !Number.isFinite(submit) ||
        submit < 0 ||
        !(minutes > 0 && minutes <= 525600) ||
        !Number.isInteger(gpus) ||
        gpus < 1 ||
        gpus > 4096 ||
        (start !== null && !(Number.isFinite(start) && start >= submit))
      ) {
        throw Error(
          "Invalid job on line " +
            (i + 2) +
            ". Check times, duration and GPU count.",
        );
      }
      jobs.push({
        submit,
        minutes,
        gpus,
        observed: start === null ? null : start - submit,
      });
    }
    jobs.sort((a, b) => a.submit - b.submit);
    const offset = jobs[0].submit;
    for (const job of jobs) job.submit -= offset;
    return jobs;
  }

  // A min heap stores one release per running job. The queue is strict FIFO.
  function replay(jobs, capacity, rental = false, startup = 0) {
    let free = capacity,
      now = 0,
      finish = 0,
      hours = 0,
      rented = 0;
    const heap = [],
      waits = [];
    function push(job) {
      let i = heap.length;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].end <= job.end) break;
        heap[i] = heap[p];
        i = p;
      }
      heap[i] = job;
    }
    function release() {
      const top = heap[0],
        last = heap.pop();
      free += top.gpus;
      now = Math.max(now, top.end);
      if (!heap.length) return;
      let i = 0;
      while (2 * i + 1 < heap.length) {
        let j = 2 * i + 1;
        if (j + 1 < heap.length && heap[j + 1].end < heap[j].end) j++;
        if (heap[j].end >= last.end) break;
        heap[i] = heap[j];
        i = j;
      }
      heap[i] = last;
    }
    for (const job of jobs) {
      if (job.gpus > capacity && !rental) return null;
      now = Math.max(now, job.submit);
      while (
        heap.length &&
        (heap[0].end <= now || (!rental && free < job.gpus))
      )
        release();
      const delay = free < job.gpus ? startup : 0;
      const end = now + delay + job.minutes;
      const h = (job.gpus * job.minutes) / 60;
      if (free < job.gpus) rented += h;
      else {
        free -= job.gpus;
        hours += h;
        push({ end, gpus: job.gpus });
      }
      finish = Math.max(finish, end);
      waits.push(now + delay - job.submit);
    }
    return {
      waits,
      finish,
      hours,
      rented,
      utilization: (hours * 60) / (capacity * finish),
    };
  }
  function backfill(jobs, capacity, lookahead = 32) {
    return dispatch(jobs, capacity, "backfill", lookahead);
  }

  // Each replay trains its own online estimates using simulated completions.
  // A class is the GPU count requested. Unseen classes use the pooled mean.
  function dispatch(jobs, capacity, policy, lookahead = 32) {
    if (policy === "fifo") return replay(jobs, capacity);
    if (!["backfill", "fit", "shortest", "learned"].includes(policy))
      throw Error("Unknown queue policy");
    if (!Number.isInteger(lookahead) || lookahead < 0)
      throw Error("Lookahead must be a nonnegative integer");
    const history = new Map();
    let completed = 0, mean = 0;
    function observe(job) {
      mean += (job.minutes - mean) / ++completed;
      const group = history.get(job.gpus) ?? { count: 0, mean: 0 };
      group.mean += (job.minutes - group.mean) / ++group.count;
      history.set(job.gpus, group);
    }
    function rank(job) {
      if (policy === "shortest") return job.minutes;
      if (policy === "learned") return history.get(job.gpus)?.mean ?? mean;
      return 0;
    }

    if (jobs.some((j) => j.gpus > capacity)) return null;
    const active = [],
      waits = new Array(jobs.length),
      pending = [];
    let next = 0,
      now = 0,
      free = capacity,
      finish = 0,
      hours = 0,
      filled = 0,
      bypasses = 0;
    function start(index) {
      const job = jobs[index],
        end = now + job.minutes;
      waits[index] = now - job.submit;
      free -= job.gpus;
      hours += (job.gpus * job.minutes) / 60;
      finish = Math.max(finish, end);
      let lo = 0,
        hi = active.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (active[mid].end <= end) lo = mid + 1;
        else hi = mid;
      }
      active.splice(lo, 0, { end, gpus: job.gpus, index });
    }
    // Keep just the first lookahead+1 unscheduled jobs in the buffer.
    while (next < jobs.length || pending.length) {
      while (next < jobs.length && pending.length <= lookahead)
        pending.push(next++);
      const head = jobs[pending[0]];
      now = Math.max(now, head.submit);
      while (active.length && active[0].end <= now) {
        const done = active.shift();
        free += done.gpus;
        if (policy === "learned") observe(jobs[done.index]);
      }
      if (policy !== "backfill") {
        // Limit head-of-line overtaking even when shorter jobs keep arriving.
        let best = -1, score = Infinity;
        const window = bypasses >= lookahead ? 1 : pending.length;
        let wake = active[0]?.end ?? Infinity;
        for (let i = 0; i < window; i++) {
          const job = jobs[pending[i]];
          if (job.submit > now) {
            wake = Math.min(wake, job.submit);
            break;
          }
          if (job.gpus > free) continue;
          const priority = rank(job);
          if (priority < score) {
            best = i;
            score = priority;
            if (policy === "fit") break;
          }
        }
        if (best === -1) {
          now = wake;
        } else {
          bypasses = best === 0 ? 0 : bypasses + 1;
          start(pending.splice(best, 1)[0]);
        }
        continue;
      }
      if (free >= head.gpus) {
        start(pending.shift());
        continue;
      }
      let available = free,
        reservation;
      for (const job of active) {
        available += job.gpus;
        if (available >= head.gpus) {
          reservation = job.end;
          break;
        }
      }
      let wake = active[0].end;
      for (let i = 1; i < pending.length && free > 0; i++) {
        const other = jobs[pending[i]];
        if (other.submit > now) {
          wake = Math.min(wake, other.submit);
          break;
        }
        if (other.gpus <= free && now + other.minutes <= reservation) {
          start(pending.splice(i, 1)[0]);
          filled++;
          if (next < jobs.length) pending.push(next++);
          i--;
        }
      }
      now = Math.min(wake, active[0].end);
    }
    return {
      waits,
      finish,
      hours,
      rented: 0,
      filled,
      utilization: (hours * 60) / (capacity * finish),
    };
  }
  function percentile(values, q = 0.95) {
    return [...values].sort((a, b) => a - b)[Math.ceil(values.length * q) - 1];
  }
  function diagnostics(jobs, waits) {
    const measured = [],
      predicted = [],
      errors = [];
    jobs.forEach((j, i) => {
      if (j.observed == null) return;
      measured.push(j.observed);
      predicted.push(waits[i]);
      errors.push(Math.abs(j.observed - waits[i]));
    });
    if (!measured.length) return null;
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
    return {
      count: measured.length,
      observedP95: percentile(measured),
      predictedP95: percentile(predicted),
      mae: mean(errors),
      zeroMae: mean(measured),
      bias: mean(predicted) - mean(measured),
    };
  }
  function compare(jobs, a) {
    const options = [];
    // Preserve exact second boundaries when a trace came from the Helios archive.
    const scale = a.secondsGrid ? 60 : 1;
    const input =
      scale === 1
        ? jobs
        : jobs.map((j) => ({
            ...j,
            submit: Math.round(j.submit * scale),
            minutes: Math.round(j.minutes * scale),
          }));
    for (let n = 0; n <= a.extra + 1; n++) {
      const cloud = n > a.extra;
      const added = cloud ? 0 : n;
      const result = cloud
        ? replay(input, a.current, true, (a.startup ?? 0) * scale)
        : dispatch(input, a.current + added, a.policy ?? "fifo");
      const label = cloud
        ? "Rent overflow"
        : n
          ? "Add " + n + " GPU" + (n === 1 ? "" : "s")
          : "Current fleet";
      if (!result) {
        options.push({ label, feasible: false });
        continue;
      }
      const waits = result.waits.map((w) => w / scale);
      const finish = result.finish / scale,
        hours = result.hours / scale,
        rented = result.rented / scale,
        utilization = result.utilization;
      const fit = n === 0 ? diagnostics(jobs, waits) : null;
      const p95 = percentile(waits);
      const cost =
        added * a.price + a.repeats * (a.rate * rented + a.energy * hours);
      options.push({
        label,
        feasible: true,
        p95,
        p99: percentile(waits, 0.99),
        finish,
        hours,
        rented,
        utilization,
        cost,
        mae: fit?.mae ?? null,
        fit,
        filled: result.filled ?? 0,
        meets: p95 <= a.target,
      });
    }
    const winner = options
      .filter((o) => o.meets)
      .sort((a, b) => a.cost - b.cost || a.p95 - b.p95)[0];
    return { options, winner };
  }
  return { parse, replay, backfill, dispatch, diagnostics, percentile, compare };
})();
if (typeof module !== "undefined") module.exports = Engine;
