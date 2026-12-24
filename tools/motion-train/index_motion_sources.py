"""Register local motion-source takes; do not copy videos or split frames.

Input is a JSON list of explicit path/group/split and optional observation file.
Related runs must be assigned the same correlation group by the curator.
"""
import argparse
import json
from pathlib import Path
import numpy as np
from motion_acquisition import compare_video_identity, read_json, write_json, probe_video, video_identity


def validate_grouping(records):
    splits, duplicates = {}, {}
    for record in records:
        group, split, identity = record["group"], record["split"], record["identity"]
        if not group or split not in ("unassigned", "train", "validation", "holdout"):
            raise ValueError("A correlation group and explicit valid split are required")
        if splits.setdefault(group, split) != split:
            raise ValueError(f"Correlation group crosses splits: {group}")
        if duplicates.setdefault(identity, (group, split)) != (group, split):
            raise ValueError("Identical source cannot be assigned to another group or split")


def index_sources(entries):
    records = []
    for entry in entries:
        path = Path(entry["path"]).resolve(strict=True)
        if not path.is_file():
            raise ValueError("Each entry must name one original media file")
        identity = video_identity(path)
        width, height, pts = probe_video(path)
        obs = entry.get("observation")
        binding = annotation_binding = None
        if obs is not None:
            observation_path = Path(obs).resolve(strict=True)
            observation = read_json(observation_path)
            binding = compare_video_identity(observation, identity)
            annotation_binding = observation.get("annotationBinding", "legacy-unbound")
            if (observation.get("sourceKind") != "video" or observation.get("dimensions") != [width, height]
                or observation.get("frameCount") != len(pts)
                or not np.allclose(observation.get("timestampsSeconds", []), pts - pts[0], rtol=0, atol=1e-6)):
                raise ValueError("Observation metadata does not match this source")
            obs = str(observation_path)
        records.append(dict(path=str(path),identity=identity,group=entry["group"],split=entry["split"],
            dimensions=[width,height],frameCount=len(pts),lastPtsSeconds=float(pts[-1]-pts[0]),
            observation=obs,observationBinding=binding,annotationBinding=annotation_binding,trainingEligible=False))
    validate_grouping(records)
    unique = {r["identity"]: r for r in records}
    return dict(schema="motion-source-index-v0",records=records,uniqueSources=len(unique),
        uniqueLabeledSources=len({r["identity"] for r in records if r["observation"]}),
        totalUniqueFrameCount=sum(r["frameCount"] for r in unique.values()),
        scope="Registration only; exact files deduplicated, curator groups related generations, every source requires task-specific review before training.")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True)
    parser.add_argument("--out", required=True)
    args=parser.parse_args()
    result=index_sources(read_json(args.manifest))
    write_json(args.out,result)
    print(json.dumps({k:v for k,v in result.items() if k!="records"},indent=2))


if __name__=="__main__":
    main()
