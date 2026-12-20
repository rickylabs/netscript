#!/usr/bin/env python3
"""Reads the benchmark receipts that all-stacks.csv names and writes data.json for the charts.

python3 extract.py <all-stacks.csv> <folder of the benchmark repository>

The names of the stacks, the two NetScript versions (`series`) and the ranges of repeated runs (`runs`)
come from the data.json that is already here. `series.<id>.from` is the name of the version in the CSV
file, `series.<id>.version` is the text in the method section.
"""
import csv
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).parent
PERCENTILES = ("P50", "P90", "P95", "P99", "P999", "Max")
OPERATIONS = ("list", "detail", "create", "update", "delete")
MIB = 1048576


def short(value):
    if value is None:
        return None
    value = float(value)
    return round(value, 2) if value < 10 else round(value, 1) if value < 100 else round(value)


def latency(entry):
    return [short(entry[p]) for p in PERCENTILES]


def size(entry):
    return entry["bytes"] if isinstance(entry, dict) else entry


def full_application(row, receipt):
    """CPU per request, image size, latency by operation and the rate ramp."""
    closed = receipt["closed64"]
    load = closed["load"]
    cpu = closed["cpuMsPerRequest"]
    ramp = receipt.get("capacity") or {}
    cell = {
        "cpu": [round(cpu.get(part, 0), 3) for part in ("deployment", "db", "redis", "otel")],
        "img": round(size(receipt["image"]["deployment"]) / MIB),
        "slo": ramp.get("capacityRps"),
    }

    def by_operation(measured):
        return [latency(measured["latencyMs"])] + [
            latency(measured["perOperation"][name]["latencyMs"]) for name in OPERATIONS
        ]

    cell["L"] = [by_operation(load)]
    points = []
    for name in ("equal200", "equal50"):
        stage = receipt.get(name)
        passed = stage and stage.get("verdict") == "pass"
        cell["L"].append(by_operation(stage["load"]) if passed else None)
        if passed:
            ms = stage["load"]["latencyMs"]
            points.append([stage["rate"], short(ms["P50"]), short(ms["P99"]), 1])
    for step in ramp.get("steps", []):
        ms = step["load"].get("latencyMs") or {}
        if ms.get("P99") is not None:
            passed = 1 if step["verdict"] == "pass" else 0
            points.append([step["rate"], short(ms["P50"]), short(ms["P99"]), passed])
    cell["load"] = sorted(points)
    if row["vcpu"] == "2":
        cell["warm"] = [round(step["rps"]) for step in receipt.get("warmup", [])]
    if row["app"].startswith("netscript"):
        cell["n"] = [load["perOperation"][name]["ok"] for name in OPERATIONS]
        cell["cache"] = [load.get("cacheHits"), load.get("cacheMisses")]
    return cell


def main(table, results):
    before = json.loads((HERE / "data.json").read_text())
    labels, cells = before["labels"], {}
    ids = {series["from"]: name for name, series in before["series"].items()}
    for row in csv.DictReader(open(table)):
        app = ids.get(row["app"], row["app"])
        if app not in labels or row["group"] == "without-orm":
            continue
        receipt = json.loads((results / row["receipt"]).read_text())
        key = f"{row['mode']}.{row['vcpu']}"
        cell = {
            "rps": round(float(row["rps"])),
            "p": latency(receipt["closed64"]["load"]["latencyMs"]),
            "peak": round(float(row["peakMiB"])),
            "idle": round(float(row["idleMiB"])),
        }
        runs = before["cells"].get(key, {}).get(app, {}).get("runs")
        if runs:
            cell["runs"] = runs
        if row["infraLimited"] == "True":
            cell["cap"] = 1
        if row["mode"] == "batteries":
            cell.update(full_application(row, receipt))
        cells.setdefault(key, {})[app] = cell
    kept = {name: before[name] for name in ("database", "series", "labels", "web", "runtimes", "lighthouse", "features", "support")}
    body = {**kept, "cells": cells, "cold": before["cold"]}
    (HERE / "data.json").write_text(json.dumps(body, separators=(",", ":"), ensure_ascii=False))
    print({key: len(stacks) for key, stacks in cells.items()})


if __name__ == "__main__":
    main(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]))
