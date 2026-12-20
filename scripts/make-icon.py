"""Generate the Windows ICO and macOS PNG from the source artwork.

The ICO carries the dimensions used by Windows at 100%-400% DPI.
The monochrome artwork uses a transparent canvas in both formats.

Usage:
  python scripts/make-icon.py                   # regenerate icon.ico and icon.png
  python scripts/make-icon.py --trim            # 先按内容裁掉四周留白（单色图形用）
  python scripts/make-icon.py --source X.jpg    # use a different artwork
"""

import argparse
from pathlib import Path

from PIL import Image, ImageChops, ImageOps

SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]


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
    source = source.convert("RGBA")
    # 浅色描边和白底属于原图底板，将其移除并保留黑色线条的抗锯齿。
    coverage = ImageOps.invert(source.convert("L")).point(
        lambda value: round(max(0, value - 64) * 255 / (255 - 64))
    )
    alpha = ImageChops.multiply(coverage, source.getchannel("A"))
    icon = Image.new("RGBA", source.size)
    icon.putalpha(alpha)
    return icon.resize((size, size), Image.LANCZOS)


def main() -> None:
    root = Path(__file__).resolve().parent.parent
    assets = root / "src-tauri" / "icons"
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=assets / "app-source.jpg")
    parser.add_argument("--out", type=Path, default=assets / "icon.ico")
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
    png_path = args.out.with_suffix(".png")
    largest.save(png_path, format="PNG")
    print(f"wrote {png_path} ({png_path.stat().st_size} bytes)")
    print(f"wrote {args.out} ({args.out.stat().st_size} bytes, sizes={SIZES})")


if __name__ == "__main__":
    main()
