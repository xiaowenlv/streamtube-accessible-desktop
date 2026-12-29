"""Generate valid Tauri v2 icon assets (32x32, 128x128, 128x128@2x, icon.ico)."""

from pathlib import Path
from PIL import Image, ImageDraw


def make_icon(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (11, 87, 208, 255))
    draw = ImageDraw.Draw(img)
    pad = max(2, size // 10)
    radius = max(4, size // 5)
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=radius,
        fill=(11, 87, 208, 255),
        outline=(255, 255, 255, 220),
        width=max(1, size // 28),
    )
    cx, cy = size // 2, size // 2
    tri = [
        (cx - size // 6, cy - size // 4),
        (cx - size // 6, cy + size // 4),
        (cx + size // 4, cy),
    ]
    draw.polygon(tri, fill=(255, 255, 255, 255))
    return img


def main() -> None:
    out_dir = Path(__file__).resolve().parent.parent / "src-tauri" / "icons"
    out_dir.mkdir(parents=True, exist_ok=True)
    make_icon(32).save(out_dir / "32x32.png")
    make_icon(128).save(out_dir / "128x128.png")
    make_icon(256).save(out_dir / "128x128@2x.png")
    make_icon(256).save(
        out_dir / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"Generated Tauri icons in {out_dir}")


if __name__ == "__main__":
    main()
