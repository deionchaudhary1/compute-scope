# Lab: Can a lower mean hide a slower job?

**Goal (30 minutes).** Make a scheduling recommendation and defend it with a counterexample. Open [the simulator](placement.html) locally and use **Load delay example**. It replaces the form with a five-job trace.

1. Before looking at the table, draw two four-GPU hosts. Mark job 1 on H100 until minute 10 and job 2 on one A100 until minute 9. Which job blocks the queue at minute 1? Can the last job fit at minute 3?
2. Compare first fit with first fit plus backfill. Choose **All jobs**. Job 3 starts at minute 10 under both schedules. Job 5 borrows three A100s until minute 14. Job 4 needs all four and now starts at 14 instead of 10.
3. Reconcile the numbers. Job 5 saves 8 minutes, job 4 loses 4, and the other three tie. Mean wait falls from 5 to 4.2 minutes. The worst wait rises from 9 to 12. Choose **Largest delays** to find the affected job. Reverse the policies and predict the signs in the export.
4. Change job 5's duration from 11 to 7 and compare again. It now finishes at minute 10, so job 4 can start on time. Why is the completion handled before the next admission?

**Read in order.** Trace the eligibility test in [placement.js](placement.js), the two event times in the scheduling loop, then the row pairing in `compareWaits`. Find the capacity sweep in [placement.test.js](placement.test.js). Run `node --test placement.test.js`.

**Try it yourself.** Write a case where a wildcard job takes the wrong host. Compare host selection while holding admission order fixed. Explain why the input position identifies a job even when two arrival times are identical, and why this simulation cannot establish measured production savings.

## Which host can go offline?

1. Click **Reset**. Keep **First fit + backfill** as the new schedule. For each host, cross it out and list jobs that cannot fit anywhere. Do eight GPUs split between two hosts help job 2?
2. Click **Test host outages**. Losing host 1 strands job 2. Losing host 3 strands job 3. Removing host 2 leaves every request feasible. Compare the two time changes for this row.
3. In the exported JSON, inspect `outages.rows[1].worst`. Job 5 waits 26 extra minutes, but job 2 still has the longest wait at 29. With five jobs, the nearest-rank p95 is the maximum. The finish time moves by only 12 minutes because other work overlaps.
4. Append another `A100,4` host. Compare again and repeat the test. Predict which outages are still infeasible. Find the duplicate-host shortcut in [hostOutages](placement.js) and explain why the [wildcard test](placement.test.js) requires a separate replay for nonadjacent copies.

For a maintenance recommendation, state a deadline and a per-job tolerance. Would your answer change if a host were removed halfway through an active job? Identify the missing restart assumptions.
