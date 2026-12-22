"""The API uses only Pillow's Image/ImageOps decoding and re-encoding (POST-004).

CI ignores GHSA-rr9w-vmjp-9cg9 (an ImageMath divide crash with no fixed Pillow release yet) on
that basis; this test fails if ImageMath, or eval-style image math, comes into use.
"""

from __future__ import annotations

import pathlib

import app

FORBIDDEN = ("ImageMath",)


def test_the_api_does_not_use_pillow_image_math() -> None:
    root = pathlib.Path(app.__file__).parent
    offenders = [
        str(path.relative_to(root))
        for path in root.rglob("*.py")
        if any(name in path.read_text(encoding="utf-8") for name in FORBIDDEN)
    ]
    assert offenders == []
