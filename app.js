"use strict";
const el = (id) => document.getElementById(id);
const settings = [
  ["current", "Installed GPUs", 4, 1, 4096],
  ["extra", "Max additions", 4, 1, 24],
  ["target", "Target p95 (min)", 30, 0, 100000],
  ["price", "Purchase per GPU ($)", 8000, 0, 1e7],
  ["rate", "Rental per GPU-h ($)", 3, 0, 1e5],
  ["energy", "Local per GPU-h ($)", 0.2, 0, 1e5],
  ["repeats", "Workload repeats", 250, 1, 100000],
];
settings.forEach(([id, name, value, min, max], i) => {
  const label = document.createElement("label");
  label.textContent = name;
  const input = document.createElement("input");
  Object.assign(input, {
    id,
    value,
    min,
    max,
    type: "number",
    step: i >= 3 && i <= 5 ? "0.01" : "1",
    required: true,
  });
  label.append(input);
  el(i < 3 ? "capacity" : "cost").append(label);
});
const demo = Array.from({ length: 48 }, (_, i) =>
  [10 * i, [30, 15, 50, 25, 80, 20][i % 6], i % 5 === 0 ? 2 : 1].join(","),
);
let jobs, report;
for (const c of Helios.clusters) {
  el("trace").add(
    new Option("Venus / " + c.vc + " · " + c.capacity + " GPUs", c.vc),
  );
}
el("reference").innerHTML = [
  ...Helios.summary.rows,
  { vc: "Overall", ...Helios.summary.comparison },
]
  .map(
    (r) =>
      "<tr>" +
      [
        r.vc,
        r.fifo.count,
        r.fifo.mae.toFixed(2),
        r.backfill.mae.toFixed(2),
        r.fit.mae.toFixed(2),
        r.shortest.mae.toFixed(2),
        r.learned.mae.toFixed(2),
        r.fifo.zeroMae.toFixed(2),
      ]
        .map((x) => "<td>" + x + "</td>")
        .join("") +
      "</tr>",
  )
  .join("");
el("trace").onchange = () => {
  const c = Helios.clusters.find((t) => t.vc === el("trace").value);
  if (!c) return reset();
  jobs = c.jobs.map(([submit, minutes, gpus, wait]) => ({
    submit: (submit - c.jobs[0][0]) / 60,
    minutes: minutes / 60,
    gpus,
    observed: wait / 60,
  }));
  el("current").value = c.capacity;
  el("repeats").value = 3;
  el("policy").value = "backfill";
  describe("Helios · May–Aug 2020 · " + c.vc, false);
};
function load(raw, name, isDemo = false) {
  jobs = Engine.parse(raw);
  el("trace").selectedIndex = isDemo ? 0 : -1;
  describe(name, isDemo);
}
function describe(name, isDemo) {
  el("source").textContent = name;
  el("reset").hidden = isDemo;
  el("volume").textContent =
    jobs.length +
    " jobs · " +
    jobs.reduce((s, j) => s + (j.minutes * j.gpus) / 60, 0).toFixed(1) +
    " GPU-hours";
  el("error").textContent = "";
  render();
}
function reset() {
  for (const [id, , value] of settings) el(id).value = value;
  el("policy").value = "fifo";
  el("startup").value = 5;
  load(["submit,minutes,gpus", ...demo].join("\n"), "Synthetic workday", true);
}
const money = (x) =>
  x.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  });
const num = (x) => Number(x.toFixed(2)).toLocaleString("en-US");
function render() {
  const valid = el("settings").checkValidity();
  el("result").hidden = !valid;
  el("export").disabled = !valid;
  if (!valid) return;
  const a = Object.fromEntries(
    settings.map(([id]) => [id, el(id).valueAsNumber]),
  );
  a.policy = el("policy").value;
  a.secondsGrid = !!el("trace").value;
  a.startup = el("startup").valueAsNumber;
  const { options, winner } = Engine.compare(jobs, a);
  const fit = options[0].fit;
  el("policy-note").textContent = {
    fifo: "A waiting job blocks all later jobs.",
    backfill: "Uses known runtimes to fit short jobs into gaps.",
    fit: "Runs the oldest job that fits without reserving a future slot.",
    shortest: "Ranks by actual duration. A hindsight comparison only.",
    learned: "Estimates duration from completed jobs requesting the same GPU count. Falls back to the overall mean.",
  }[a.policy];
  el("validation").textContent = fit
    ? "Full trace · " +
      fit.count.toLocaleString() +
      " recorded starts. Mean absolute error: " +
      num(fit.mae) +
      " min. Zero-wait baseline: " +
      num(fit.zeroMae) +
      " min. " +
      (fit.mae > fit.zeroMae
        ? "This scenario misses actual waits by more than the baseline."
        : "")
    : "Scenario estimate. Include recorded starts and a sufficient fleet size to compare predicted waits.";
  el("validation").classList.toggle("caution", !!fit && fit.mae > fit.zeroMae);
  report = {
    workload: el("source").textContent,
    jobs: jobs.length,
    assumptions: a,
    options,
    recommended: winner?.label ?? null,
    provenance: el("trace").value
      ? {
          source: Helios.summary.source,
          sha256: Helios.summary.sha256,
          vc: el("trace").value,
          license: "CC BY 4.0",
        }
      : null,
    units: "USD, minutes, GPU-hours per replay, utilization fraction",
    method: document.querySelector("#result details:last-child p").textContent,
  };
  el("verdict").textContent = winner
    ? "Lowest modeled cost within target"
    : "Queue target missed";
  el("pick").textContent = winner?.label ?? "No qualifying scenario";
  el("rationale").textContent = winner
    ? money(winner.cost) +
      " over " +
      a.repeats +
      " repeats at a " +
      a.target +
      " min queue target."
    : "Try more capacity, a different queue policy or a longer target.";
  el("stats").innerHTML = [
    [
      "Current p95",
      options[0].feasible ? num(options[0].p95) + " min" : "Too small",
    ],
    ["Proposed p95", winner ? num(winner.p95) + " min" : "—"],
    ["Local utilization", winner ? num(winner.utilization * 100) + "%" : "—"],
  ]
    .map(([k, v]) => "<div>" + k + "<strong>" + v + "</strong></div>")
    .join("");
  const max = Math.max(1, ...options.map((o) => o.p95 || 0));
  el("chart").innerHTML = options
    .map(
      (o) =>
        '<div class="bar ' +
        (o.meets ? "meets" : "") +
        '"><span>' +
        o.label +
        '</span><div><i style="width:' +
        (100 * (o.p95 || 0)) / max +
        '%"></i></div><b>' +
        (o.feasible ? num(o.p95) + (o.meets ? " ✓" : " min") : "Too small") +
        "</b></div>",
    )
    .join("");
  el("rows").innerHTML = options
    .map(
      (o) =>
        '<tr class="' +
        (o === winner ? "selected" : "") +
        '"><td>' +
        o.label +
        "</td>" +
        (o.feasible
          ? "<td>" +
            num(o.p99) +
            "</td><td>" +
            num(o.utilization * 100) +
            "%</td><td>" +
            num(o.rented) +
            "</td><td>" +
            money(o.cost) +
            "</td>"
          : '<td colspan="4">Job exceeds fleet size</td>') +
        "</tr>",
    )
    .join("");
}
el("choose").onclick = () => el("file").click();
el("file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    if (file.size > 5000000) throw Error("File exceeds 5 MB.");
    load(await file.text(), file.name);
  } catch (err) {
    el("error").textContent = err.message + " Previous workload retained.";
  } finally {
    e.target.value = "";
  }
};
el("settings").oninput = render;
el("reset").onclick = reset;
el("export").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
  );
  a.download = "capacity-report.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
reset();
