"""Checks that the TRELLIS export calls match upstream example.py, using a stand-in o_voxel module.

Run: python3 -m unittest services/trellis/test_export.py
Does not need a GPU or the real package; it checks names, argument order and the written file path.
"""
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).parent))
import worker  # noqa: E402

GLB_BYTES = b"glTF" + b"\x02\x00\x00\x00" + b"\x0c\x00\x00\x00"


class FakeMesh:
    vertices, faces, attrs, coords, layout, voxel_size = "V", "F", "A", "C", "L", 0.5
    simplified_with = None

    def simplify(self, n):
        self.simplified_with = n


class FakeGlb:
    def export(self, path, extension_webp=False):
        self.path, self.webp = path, extension_webp
        Path(path).write_bytes(GLB_BYTES)


class TrellisExport(unittest.TestCase):
    def test_export_calls_match_upstream(self):
        o_voxel = types.ModuleType("o_voxel")
        o_voxel.postprocess = types.SimpleNamespace(to_glb=mock.Mock(return_value=FakeGlb()))
        mesh = FakeMesh()
        with mock.patch.dict(sys.modules, {"o_voxel": o_voxel}):
            data = worker.TrellisBackend.export_glb(object.__new__(worker.TrellisBackend), [mesh])
        self.assertEqual(data, GLB_BYTES)
        self.assertEqual(mesh.simplified_with, 16777216)
        kwargs = o_voxel.postprocess.to_glb.call_args.kwargs
        self.assertEqual(kwargs["vertices"], "V")
        self.assertEqual(kwargs["attr_layout"], "L")
        self.assertEqual(kwargs["aabb"], [[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]])
        self.assertEqual(kwargs["decimation_target"], 1000000)
        self.assertEqual(kwargs["texture_size"], 4096)
        self.assertTrue(kwargs["remesh"])
        self.assertEqual(kwargs["remesh_band"], 1)
        self.assertEqual(kwargs["remesh_project"], 0)

    def test_fake_backend_still_returns_valid_glb(self):
        data = worker.FakeBackend().run(b"\x89PNG\r\n\x1a\n", 1)
        self.assertEqual(data[:4], b"glTF")


if __name__ == "__main__":
    unittest.main()
