#!/usr/bin/env python3
"""Generate the Mux XR favicon / PWA icon suite into public/.

The brand mark is the UI's .brand-mark chip (src/ui/styles.css): a cyan
#66d5e7 "M" in a rounded dark square on the #080b10 page background. The
SVG master is generated here so every icon is reproducible from this one
script. Requires rsvg-convert (librsvg) on PATH and Pillow.
Usage: uv run --no-project --with pillow python scripts/gen-icons.py
"""

from __future__ import annotations

import subprocess
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"

CYAN = "#66d5e7"
DARK = "#0d141c"
PAGE = "#080b10"

# The M as a stroked polyline in the 64x64 master grid.
M_PATH = "M 17 46 L 17 18 L 32 37 L 47 18 L 47 46"


def master(size: int, full_bleed: bool = False) -> str:
    """The brand chip at `size` px. Full-bleed drops the border and spans
    the background so a circular mask keeps the mark inside its safe area."""
    scale = size / 64.0
    if full_bleed:
        background = f'<rect width="{size}" height="{size}" fill="{DARK}"/>'
        glyph = (
            f'<g transform="translate({size * 0.20:.1f} {size * 0.20:.1f}) '
            f'scale({scale * 0.60:.4f})">'
            f'<path d="{M_PATH}" fill="none" stroke="{CYAN}" '
            f'stroke-width="7" stroke-linecap="square"/></g>'
        )
        return (
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" '
            f'height="{size}" viewBox="0 0 {size} {size}">'
            f"{background}{glyph}</svg>"
        )
    inset = 1.5 * scale
    corner = 16 * scale
    border = 2.5 * scale
    stroke = 7 * scale
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" '
        f'height="{size}" viewBox="0 0 {size} {size}"><title>Mux XR</title>'
        f'<rect width="{size}" height="{size}" fill="{PAGE}"/>'
        f'<rect x="{inset:.2f}" y="{inset:.2f}" width="{size - 2 * inset:.2f}" '
        f'height="{size - 2 * inset:.2f}" rx="{corner:.2f}" fill="{DARK}" '
        f'stroke="{CYAN}" stroke-width="{border:.2f}"/>'
        f'<path d="{M_PATH}" fill="none" stroke="{CYAN}" '
        f'stroke-width="{stroke:.2f}" stroke-linecap="square"/></svg>'
    )


def rasterize(svg: str, size: int, target: Path) -> None:
    result = subprocess.run(
        ["rsvg-convert", "-w", str(size), "-h", str(size), "-f", "png", "-o", str(target), "/dev/stdin"],
        input=svg.encode(),
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        raise SystemExit(f"rsvg-convert failed for {target.name}: {result.stderr.decode()}")


def main() -> None:
    (PUBLIC / "icons").mkdir(parents=True, exist_ok=True)
    (PUBLIC / "favicon.svg").write_text(master(64))
    rasterize(master(64), 96, PUBLIC / "favicon-96x96.png")
    rasterize(master(64), 180, PUBLIC / "apple-touch-icon.png")
    rasterize(master(64), 192, PUBLIC / "icons" / "icon-192.png")
    rasterize(master(64), 512, PUBLIC / "icons" / "icon-512.png")
    rasterize(master(64, full_bleed=True), 512, PUBLIC / "icons" / "icon-maskable-512.png")
    # favicon.ico: Pillow scales the 48 px raster down for the 16/32 frames.
    path = PUBLIC / ".favicon-48.tmp.png"
    rasterize(master(64), 48, path)
    Image.open(path).convert("RGBA").save(
        PUBLIC / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48)]
    )
    path.unlink()
    print(f"icons written to {PUBLIC}")


if __name__ == "__main__":
    main()
