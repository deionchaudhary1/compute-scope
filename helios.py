"""Convert the CC BY 4.0 Helios Venus trace into anonymized replay inputs."""

import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime
import hashlib
from io import TextIOWrapper
import json
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
DIGEST = "3d22a5f6c0ae669e2fcbfe4200fa9c48664507bc397c677bad8f085222c032ac"
START = "2020-05-01"
END = "2020-09-01"
TEST = "2020-08-01"


def seconds(stamp):
    return int(
        (datetime.fromisoformat(stamp) - datetime.fromisoformat(START)).total_seconds()
    )


def extract(path):
    if hashlib.sha256(path.read_bytes()).hexdigest() != DIGEST:
        raise ValueError("Archive differs from reference SHA-256")

    def rows(source, name):
        with source.open("data/Venus/" + name + ".csv") as file:
            yield from csv.DictReader(TextIOWrapper(file))

    data = defaultdict(list)
    excluded = Counter()
    with ZipFile(path) as source:
        days = [
            r for r in rows(source, "cluster_gpu_number") if START <= r["date"] < END
        ]
        if len({d["date"] for d in days}) != 123:
            raise ValueError("Incomplete calendar")
        caps = {
            k: int(days[0][k])
            for k in days[0]
            if k.startswith("vc")
            and int(days[0][k]) > 0
            and len({d[k] for d in days}) == 1
        }
        for r in rows(source, "cluster_log"):
            vc = r["vc"]
            if not START <= r["submit_time"] < END:
                continue
            if vc not in caps:
                excluded["varying_or_zero_capacity"] += 1
                continue
            width, duration, wait = map(int, (r["gpu_num"], r["duration"], r["queue"]))
            if width <= 0 or duration <= 0 or wait < 0:
                excluded["invalid_or_cpu"] += 1
                continue
            data[vc].append([seconds(r["submit_time"]), duration, width, wait])
    clusters = []
    for vc, jobs in sorted(data.items()):
        jobs.sort(key=lambda x: x[0])
        if max(j[2] for j in jobs) > caps[vc]:
            excluded["cluster_with_oversize_request"] += len(jobs)
            continue
        clusters.append(dict(vc=vc, capacity=caps[vc], jobs=jobs))
    result = dict(
        archive_sha256=DIGEST,
        excluded=excluded,
        cutoff=seconds(TEST),
        clusters=clusters,
    )
    out = ROOT / "local"
    out.mkdir(exist_ok=True)
    (out / "venus.json").write_text(json.dumps(result))
    for c in clusters:
        print(
            c["vc"],
            c["capacity"],
            len(c["jobs"]),
            sum(j[0] >= result["cutoff"] for j in c["jobs"]),
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    extract(parser.parse_args().archive)
