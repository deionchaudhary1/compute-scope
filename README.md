# ComputeScope

ComputeScope compares buying GPUs, changing queue policy and renting overflow capacity. Open [index.html](index.html) in a browser. All parsing, simulation and JSON export run locally.

![Scenario comparison for the vc8Gr virtual cluster](preview.png)

## How close is a simulated queue to the real one?

I replayed 48,606 GPU jobs across nine constant-capacity virtual clusters in [SenseTime Helios](https://github.com/S-Lab-System-Group/HeliosData). May through July initialize each queue. The final 15,707 August arrivals yielded these pooled results in minutes.

| Method | Mean absolute wait error | Simulated p95 wait |
|---|---:|---:|
| First in, first out | 61.07 | 514.92 |
| Reservation backfill | 19.37 | 76.78 |
| Predict zero for every job | 13.88 | 0 |

The actual p95 was **10.18 minutes**. Backfill substantially improved on FIFO, yet both overpredicted the tail and lost to a zero-wait baseline on average absolute error. Cluster behavior varies. In vc8Gr, backfill estimated a p95 of 11.28 minutes against 11.27 observed. In vcHvQ, it estimated 213.38 against 10.13. Use this as a scenario simulator. Hardware purchasing decisions need local validation.

Select a Venus trace to explore it, then change the queue policy and open the study table. The live panel scores the entire selected trace at the configured capacity. The fixed study scores August only at recorded capacity. The example costs are editable placeholders.

Run from this directory with Node 22. No dependencies or download required.

```sh
node --test test.js scheduler.test.js
node benchmark.js
```

[Raw results](results.json) · [Original archive, CC BY 4.0 attribution and reproduction](DATA.md)

The demo replays a synthetic 48-job workday. Change the wait target or rental rate and observe when buying another GPU becomes cheaper. Each repeat represents another complete, independent replay. Set repeats to match the number of times the workload is expected over the purchase horizon. All initial prices are illustrative.

## Import a workload

Use the [sample](sample.csv) with two installed GPUs to get zero mean absolute error against its hand-calculated start times. The simple CSV header is `submit,minutes,gpus,start`. Submit and start are minutes from a common origin, minutes is runtime, and start is optional. Use unquoted numbers. File limits are 5 MB and 20,000 jobs.

For Slurm, select completed, homogeneous GPU allocations with one row per job, no steps. An example export command is

```sh
sacct -X -P -S 2026-01-01 -E 2026-02-01 --state=COMPLETED --format=Submit,Start,ElapsedRaw,AllocTRES
```

Keep the header and filter out non-GPU jobs. AllocTRES must include gres/gpu=N. Use consistent timestamps in the browser's timezone or include offsets. The parser also accepts a single gpu:type:N AllocGRES value. Invalid rows reject the entire import and leave the previous data available.

## Interpretation

The FIFO simulator uses a min-heap of finish times. The backfill simulator maintains a sorted list of active releases and reserves the earliest possible start of the oldest waiting job. It checks up to 32 later jobs at a time, admitting ones that fit idle GPUs and finish by that reservation. These choices can change later job ordering, so adding capacity does not guarantee lower p95. Both policies assume identical GPUs.

Each replay starts empty. Local use is allocated GPU time divided by GPU capacity over the whole replay, including idle periods. This is an allocation measure, independent of processor activity. A local job that cannot fit makes that option infeasible.

Overflow immediately assigns any job that cannot start locally to unlimited cloud capacity. Startup delay counts toward queue time but is unbilled. Runtime is unchanged. The lowest cost feasible option satisfying the nearest-rank p95 wait target wins. If none qualifies, the app says so. Costs exclude existing capital, idle power, transfers, lead times and administrative overhead.
