import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import numpy as np
from motion_acquisition import video_identity
from index_motion_sources import index_sources, validate_grouping


class SourceGrouping(unittest.TestCase):
    def test_same_file_and_related_generation_stay_in_one_split(self):
        a={"group":"clip-family-a","split":"train","identity":"same-file"}
        validate_grouping([a,dict(a),dict(a,identity="related")])
        for bad in (dict(a,group="other"),dict(a,split="holdout"),
                    dict(a,identity="different",split="validation")):
            with self.assertRaises(ValueError):
                validate_grouping([a,bad])

    def test_different_movies_with_identical_metadata_do_not_share_observations(self):
        with TemporaryDirectory() as tmp:
            base=Path(tmp); a=base/"a.mp4"; b=base/"b.mp4"; observation=base/"obs.json"
            a.write_bytes(b"first movie"); b.write_bytes(b"other movie")
            common=dict(sourceKind="video",dimensions=[960,720],frameCount=2,timestampsSeconds=[0,.04])
            row=dict(path=str(a),group="comparison",split="holdout",observation=str(observation))
            observation.write_text(json.dumps(dict(common,sourceIdentity=video_identity(a))))
            with patch("index_motion_sources.probe_video",return_value=(960,720,np.array([3.,3.04]))):
                self.assertEqual(index_sources([row])["records"][0]["observationBinding"],"exact-original")
                with self.assertRaisesRegex(ValueError,"identity mismatch"):
                    index_sources([dict(row,path=str(b))])
                observation.write_text(json.dumps(common))
                legacy=index_sources([dict(row,path=str(b))])["records"][0]
                self.assertEqual(legacy["observationBinding"],"legacy-unbound")
                self.assertFalse(legacy["trainingEligible"])


if __name__=="__main__":
    unittest.main()
