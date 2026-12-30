# Lab: Can a lower mean hide a slower job?

**Goal (30 minutes).** Make a scheduling recommendation and defend it with a counterexample. Open [the simulator](placement.html) locally and use **Load delay example**. It replaces the form with a five-job trace.

1. Before looking at the table, draw two four-GPU hosts. Mark job 1 on H100 until minute 10 and job 2 on one A100 until minute 9. Which job blocks the queue at minute 1? Can the last job fit at minute 3?
2. Compare first fit with first fit plus backfill. Choose **All jobs**. Job 3 starts at minute 10 under both schedules. Job 5 borrows three A100s until minute 14. Job 4 needs all four and now starts at 14 instead of 10.
3. Reconcile the numbers. Job 5 saves 8 minutes, job 4 loses 4, and the other three tie. Mean wait falls from 5 to 4.2 minutes. The worst wait rises from 9 to 12. Choose **Largest delays** to find the affected job. Reverse the policies and predict the signs in the export.
4. Change job 5's duration from 11 to 7 and compare again. It now finishes at minute 10, so job 4 can start on time. Why is the completion handled before the next admission?

**Read in order.** Trace the eligibility test in [placement.js](placement.js), the two event times in the scheduling loop, then the row pairing in `compareWaits`. Find the capacity sweep in [placement.test.js](placement.test.js). Run `node --test placement.test.js`.

**Try it yourself.** Write a case where a wildcard job takes the wrong host. Compare host selection while holding admission order fixed. Explain why the input position identifies a job even when two arrival times are identical, and why this simulation cannot establish measured production savings.
