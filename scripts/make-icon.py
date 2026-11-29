"""Generate Assets/app.ico from the source artwork.

The shell picks the closest size out of the ICO at 100%-400% DPI, so the file
carries every size Windows asks for. The artwork sits on a white canvas, so
corners are rounded and a hairline border is drawn: without it the icon has no
edge on a light title bar.

Usage:
  python scripts/make-icon.py                   # regenerate app.ico
  python scripts/make-icon.py --trim            # 先按内容裁掉四周留白（单色图形用）
  python scripts/make-icon.py --source X.jpg    # use a different artwork
"""

import argparse
from pathlib import Path

from PIL import Image, ImageDraw

SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
SUPERSAMPLE = 4
RADIUS_RATIO = 0.20
BORDER_RATIO = 0.006
BORDER_COLOR = (198, 201, 232, 255)


def trim_to_content(image: Image.Image, margin_ratio: float = 0.06) -> Image.Image:
    """裁到内容外接框再补成正方形：细笔画的图形留白太多时，小尺寸会糊成一片。"""
    box = image.convert("L").point(lambda value: 255 if value < 245 else 0).getbbox()
    if box is None:
        return image

    left, top, right, bottom = box
    margin = int(max(right - left, bottom - top) * margin_ratio)
    cropped = image.crop((
        max(0, left - margin),
        max(0, top - margin),
        min(image.width, right + margin),
        min(image.height, bottom + margin),
    ))

    side = max(cropped.size)
    square = Image.new(image.mode, (side, side), image.getpixel((0, 0)))
    square.paste(cropped, ((side - cropped.width) // 2, (side - cropped.height) // 2))
    return square


def render(source: Image.Image, size: int) -> Image.Image:
    edge = size * SUPERSAMPLE
    canvas = source.resize((edge, edge), Image.LANCZOS).convert("RGBA")
    radius = int(edge * RADIUS_RATIO)

    mask = Image.new("L", (edge, edge), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, edge - 1, edge - 1], radius=radius, fill=255
    )
    canvas.putalpha(mask)

    border = Image.new("RGBA", (edge, edge), (0, 0, 0, 0))
    ImageDraw.Draw(border).rounded_rectangle(
        [0, 0, edge - 1, edge - 1],
        radius=radius,
        outline=BORDER_COLOR,
        width=max(1, int(edge * BORDER_RATIO)),
    )
    return Image.alpha_composite(canvas, border).resize((size, size), Image.LANCZOS)


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    assets = root / "MeetStar-Launcher.Backend" / "Assets"
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=assets / "app-source.jpg")
    parser.add_argument("--out", type=Path, default=assets / "app.ico")
    parser.add_argument("--trim", action="store_true", help="按内容裁掉四周留白")
    args = parser.parse_args()

    source = Image.open(args.source)
    if args.trim:
        source = trim_to_content(source)
    if source.width != source.height:
        side = min(source.size)
        left = (source.width - side) // 2
        top = (source.height - side) // 2
        source = source.crop((left, top, left + side, top + side))

    # ICO sizes are downsampled by the writer from the largest frame it is given.
    largest = render(source, max(SIZES))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    largest.save(args.out, format="ICO", sizes=[(s, s) for s in SIZES])
    print(f"wrote {args.out} ({args.out.stat().st_size} bytes, sizes={SIZES})")


if __name__ == "__main__":
    main()
