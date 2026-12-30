# KTX2 test fixtures

Source: the three.js repository (`examples/textures/ktx2/`, dev branch,
fetched 2026-12-30). three.js is licensed under the MIT License; these are
small synthetic test-pattern textures generated with Khronos `toktx` for its
KTX2 loader test suite.

| File | Encoding | Used by |
|---|---|---|
| `2d_etc1s.ktx2` | ETC1S (BasisLZ supercompression), 40x40, 6 mips | BasisLZ transcode tests (unit + browser) |
| `2d_uastc.ktx2` | UASTC (BasisLZ supercompression), 40x40, 6 mips | UASTC transcode tests |
| `2d_rgba8.ktx2` | Uncompressed RGBA8 (no supercompression) | Direct-upload parser tests |
| `2d_bc1.ktx2` | BC1 compressed (vkFormat, no supercompression) | GPU-extension-gated path tests |

The ETC1S/UASTC files are lossy: transcoded pixels are only asserted within
compression tolerance (quadrant color proximity), never byte-exact.
