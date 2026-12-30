# ComputeScope

ComputeScope compares buying GPUs, changing queue policy and renting overflow capacity. Open [index.html](index.html) in a browser. All parsing, simulation and JSON export run locally.

![Scenario comparison for the vc8Gr virtual cluster](preview.png)

## Mixed GPU fleets

Open [the placement simulator](placement.html) to compare first fit against best fit. Paste up to 256 hosts as `type,gpus` and 20,000 jobs as `submit,minutes,gpus,type`, without headers. Types are exact labels. A job can request `*` for any type. All GPUs for one job must be on the same machine. Export includes each placement, time waiting, and time spent blocked at the front despite sufficient free compatible GPUs spread across hosts.

In the synthetic example, placing the first four-GPU request on the smaller H100 host keeps the eight-GPU host available. First fit strands four free devices on each H100 machine for 29 minutes. Best fit avoids that delay. Both FIFO runs keep input order and use identical durations across hardware types. Utilization covers time zero through the last completion. This experiment is independent of the homogeneous Helios replay and does not establish a production speedup.

### Backfill on a mixed fleet

For each placement policy the simulator also tries backfill. When a job is blocked at the front, the scheduler scans the next 32 input positions in order. A later job must already have arrived and fit without splitting. It can use a host that could never fit the blocked request, or it must finish by the next scheduled completion. That completion is the earliest time the head could start. The simulator rechecks on releases and arrivals in the window.

| Demo policy | Backfilled jobs | Mean wait (min) | Finish (min) |
| --- | ---: | ---: | ---: |
| First fit | 0 | 20.6 | 52 |
| First fit with backfill | 3 | 5.8 | 45 |
| Best fit | 0 | 2.2 | 31 |
| Best fit with backfill | 0 | 2.2 | 31 |

In the first-fit example, job 3 uses an idle A100 host at minute 2. Job 2 still gets its eight H100s at minute 30. The rule only protects the current head and relies on exact runtimes. Later jobs can wait longer. Fragmentation minutes can also fall simply because backfill consumed free GPUs. Compare wait and finish times alongside fragmentation. Exported rows stay in input order with `aheadOf` recording the protected job number or null.

## How close is a simulated queue to the real one?

I replayed 48,606 GPU jobs across nine constant-capacity virtual clusters in [SenseTime Helios](https://github.com/S-Lab-System-Group/HeliosData). May through July initialize each queue. The final 15,707 August arrivals yielded these pooled results in minutes.

| Method | Mean absolute wait error | Simulated p95 wait | Simulated p99 wait |
|---|---:|---:|---:|
| First in, first out | 61.07 | 514.92 | 936.77 |
| Reservation backfill | 19.37 | 76.78 | 592.40 |
| Oldest fitting job | 26.26 | 252.67 | 603.73 |
| Shortest first, exact runtime | 26.78 | 146.95 | 566.03 |
| Shortest first, estimated runtime | 26.51 | 217.17 | 575.87 |
| Predict zero for every job | 13.88 | 0 | 0 |

The actual p95 was **10.18 minutes**. Backfill substantially improved on FIFO, yet all five policies overpredicted the tail and lost to a zero-wait baseline on average absolute error. Cluster behavior varies. In vc8Gr, backfill estimated a p95 of 11.28 minutes against 11.27 observed. In vcHvQ, it estimated 213.38 against 10.13. Use this as a scenario simulator. Hardware purchasing decisions need local validation.

Select a Venus trace to explore it, then change the queue policy and open the study table. The live panel scores the entire selected trace at the configured capacity. The fixed study scores August only at recorded capacity. The example costs are editable placeholders.

Run from this directory with Node 22. No dependencies or download required.

```sh
node --test test.js scheduler.test.js placement.test.js
node benchmark.js
```

[Raw results](results.json) · [Original archive, CC BY 4.0 attribution and reproduction](DATA.md)

The demo replays a synthetic 48-job workday. Change the wait target or rental rate and observe when buying another GPU becomes cheaper. Each repeat represents another complete, independent replay. Set repeats to match the number of times the workload is expected over the purchase horizon. All initial prices are illustrative.

## Scheduling tradeoffs

Oldest fit, shortest first and estimated shortest first consider the first 33 queued jobs that have arrived. Each queue head can be bypassed at most 32 times before it gets the next reservation. Ties preserve arrival order. Backfill and exact shortest first use hindsight. Estimated shortest first learns a running mean for each requested GPU count from jobs completed so far in that simulation. Unseen counts use the overall mean. Before any completions, all estimates tie. Estimates reset between replays. Recorded waits only enter scoring.

### Million-job stress test

Run `node stress.js` for a seeded synthetic queue on 64 GPUs. It checks all five engine runs for complete, nonnegative waits, GPU-time conservation and utilization bounds. Smaller randomized tests also sweep every start and finish for capacity violations. The dashboard retains its 20,000-row upload limit.

| Policy | Mean wait (min) | Worst wait (min) |
|---|---:|---:|
| FIFO | 13.26 | 174 |
| Backfill | 11.70 | 167 |
| Oldest fit | 6.26 | 205 |
| Shortest, exact | 4.57 | 803 |
| Shortest, estimated | 6.78 | 347 |

On this one generated workload, selecting the shortest jobs minimized mean wait but left the longest-waiting job in queue for 803 minutes. The limit on overtaking applies once a job reaches the head. Jobs deeper in the queue can wait much longer. Synthetic arrivals, runtimes and GPU counts are independent, so the online estimator has little signal here. These are simulated waits, separate from the historical prediction errors above.

## Import a workload

Use the [sample](sample.csv) with two installed GPUs to get zero mean absolute error against its hand-calculated start times. The simple CSV header is `submit,minutes,gpus,start`. Submit and start are minutes from a common origin, minutes is runtime, and start is optional. Use unquoted numbers. File limits are 5 MB and 20,000 jobs.

For Slurm, select completed, homogeneous GPU allocations with one row per job, no steps. An example export command is

```sh
sacct -X -P -S 2026-01-01 -E 2026-02-01 --state=COMPLETED --format=Submit,Start,ElapsedRaw,AllocTRES
```

Keep the header and filter out non-GPU jobs. AllocTRES must include gres/gpu=N. Use consistent timestamps in the browser's timezone or include offsets. The parser also accepts a single gpu:type:N AllocGRES value. Invalid rows reject the entire import and leave the previous data available.

## Interpretation

The FIFO simulator uses a min-heap of finish times. The backfill simulator maintains a sorted list of active releases and reserves the earliest possible start of the oldest waiting job. It checks up to 32 later jobs at a time, admitting ones that fit idle GPUs and finish by that reservation. These choices can change later job ordering, so adding capacity does not guarantee lower p95. All policies assume identical GPUs.

Each replay starts empty. Local use is allocated GPU time divided by GPU capacity over the whole replay, including idle periods. This is an allocation measure, independent of processor activity. A local job that cannot fit makes that option infeasible.

Overflow immediately assigns any job that cannot start locally to unlimited cloud capacity. Startup delay counts toward queue time but is unbilled. Runtime is unchanged. The lowest cost feasible option satisfying the nearest-rank p95 wait target wins. If none qualifies, the app says so. Costs exclude existing capital, idle power, transfers, lead times and administrative overhead.

### Find jobs that wait longer

In [Mixed GPU fleets](placement.html), select any baseline and candidate schedule.
The signed change is new wait minus baseline wait, in minutes. The delay and savings
filters rank jobs by absolute change before taking the top 100. Summary counts and
the JSON export include every job. The export's `comparison` records both policies,
per-job changes, total minutes saved and added, and the first maximum delay in
input order (null for no delays). Times are compared before display rounding.

Try the [five-job walkthrough](LEARNING.md) to see why protecting the current head
doesn't guarantee a shorter wait for everyone.

### Test host outages

Select a **New schedule** and click **Test host outages**. Each run removes one
host before any jobs arrive and keeps the remaining hosts in input order. The
reference is the selected schedule on the full fleet. A job that can never fit
makes the whole run infeasible. Its row reports the number of such jobs and the
first affected input position. Feasible runs show changes in p95 wait and finish
time, the count of slower jobs and the largest individual delay.

The export includes `outages.policy` and one summary per original host in
`outages.rows` only after a complete sweep. Changing the schedule or inputs clears
it. The browser uses a worker over HTTP(S). Opening the HTML directly yields
between replays, so cancellation may wait for one simulation. Adjacent identical
hosts share a replay. A mixed fleet can require up to 256 separate simulations.
This models planned unavailability before submission. Running jobs never migrate
or restart. See the [outage lab](LEARNING.md#which-host-can-go-offline).
