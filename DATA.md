# Trace source and transformation

[SenseTime HeliosData](https://github.com/S-Lab-System-Group/HeliosData) is distributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The source study is [Characterization and Prediction of Deep Learning Workloads in Large-Scale GPU Datacenters, SC 2021](https://doi.org/10.1145/3458817.3476223). The derived trace records in helios-data.js retain CC BY 4.0. The following filtering, conversion and simulation are by this project. The source authors do not endorse these estimates.

The reference archive SHA-256 is `3d22a5f6c0ae669e2fcbfe4200fa9c48664507bc397c677bad8f085222c032ac`. To verify from the original data, run these commands from the project directory with Python 3.11+ and Node 22.

```sh
curl -fL https://raw.githubusercontent.com/S-Lab-System-Group/HeliosData/master/data.zip -o data.zip
python3 helios.py data.zip
node benchmark.js --archive
```

The importer checks the archive digest and reads only the two Venus files. Invoke `node benchmark.js --write` deliberately when rebuilding the bundled report and trace from local/venus.json. For a quick offline check, `node benchmark.js` uses the embedded subset and compares the recomputed results with both saved artifacts.

## Cohort

Use all submissions from May 1 up to September 1, 2020 in Venus. Select virtual clusters with positive, identical GPU counts on all 123 dates. Exclude entire clusters with any otherwise eligible request above capacity. Keep positive GPU counts and runtimes with nonnegative queues, including time consumed by failed and cancelled runs. This selected 48,606 rows from 164,764 candidates. The capacity filter excluded 83,229 and the resource/time filter excluded 32,929. No further oversize exclusions were required.

Remove job identifiers, user identifiers, state, CPU and node information. Each row stores seconds from May 1, runtime seconds, GPU count and recorded queue seconds. Preserve source order on submission ties. Play the whole sequence from empty once per virtual cluster. Score only August arrivals, including those whose executions extend into September. The study uses seconds internally, converts waits to minutes, and pools jobs across clusters before computing metrics.

## Interpretation

Actual queue times never enter dispatch. Backfill and exact shortest first have the benefit of exact historical durations, which would need estimates online. Real deployment constraints such as heterogeneous hardware, priorities, CPU contention, borrowing capacity and node placement are omitted. This is a retrospective replay with a chronological scoring window. Mean absolute error treats each job equally. A zero-wait predictor is competitive because many jobs start immediately. A counterfactual reduction in modeled cost or queue time cannot establish realized savings.
