#!/usr/bin/env python3
"""Generate valid Tauri v2 RGBA PNG and PNG-in-ICO icon assets using only Python stdlib."""
import os
import struct
import zlib

def make_rgba_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    r_corner = size * 0.18
    cx, cy = size * 0.5, size * 0.5
    ax, ay = size * 0.36, size * 0.25
    bx, by = size * 0.36, size * 0.75
    px, py = size * 0.73, size * 0.50

    def in_tri(x: float, y: float) -> bool:
        def sign(x1, y1, x2, y2, x3, y3):
            return (x1 - x3) * (y2 - y3) - (x2 - x3) * (y1 - y3)
        d1 = sign(x, y, ax, ay, bx, by)
        d2 = sign(x, y, bx, by, px, py)
        d3 = sign(x, y, px, py, ax, ay)
        return not (((d1 < 0) or (d2 < 0) or (d3 < 0)) and ((d1 > 0) or (d2 > 0) or (d3 > 0)))

    for y in range(size):
        for x in range(size):
            dx = max(abs(x + 0.5 - cx) - (size * 0.46 - r_corner), 0.0)
            dy = max(abs(y + 0.5 - cy) - (size * 0.46 - r_corner), 0.0)
            idx = (y * size + x) * 4
            if (dx * dx + dy * dy) ** 0.5 <= r_corner:
                buf[idx:idx+4] = bytes((255, 255, 255, 255)) if in_tri(x + 0.5, y + 0.5) else bytes((0, 95, 204, 255))
            else:
                buf[idx:idx+4] = bytes((0, 0, 0, 0))
    return bytes(buf)

def encode_png(size: int, rgba: bytes) -> bytes:
    raw = bytearray()
    stride = size * 4
    for y in range(size):
        raw.append(0)
        raw.extend(rgba[y * stride:(y + 1) * stride])
    def chunk(ctype: bytes, data: bytes) -> bytes:
        c = ctype + data
        return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xffffffff)
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")

def encode_ico(entries) -> bytes:
    header = struct.pack("<HHH", 0, 1, len(entries))
    offset = 6 + 16 * len(entries)
    dirs = bytearray()
    blobs = bytearray()
    for size, png in entries:
        w = 0 if size >= 256 else size
        dirs.extend(struct.pack("<BBBBHHII", w, w, 0, 0, 1, 32, len(png), offset))
        blobs.extend(png)
        offset += len(png)
    return header + bytes(dirs) + bytes(blobs)

def main() -> None:
    out = os.path.join("src-tauri", "icons")
    os.makedirs(out, exist_ok=True)
    pngs = {}
    for sz, name in [(32, "32x32.png"), (128, "128x128.png"), (256, "128x128@2x.png")]:
        data = encode_png(sz, make_rgba_icon(sz))
        pngs[sz] = data
        with open(os.path.join(out, name), "wb") as f:
            f.write(data)
    with open(os.path.join(out, "icon.ico"), "wb") as f:
        f.write(encode_ico([(sz, pngs[sz]) for sz in (32, 128, 256)]))
    print("Generated Tauri v2 icons in", out)

if __name__ == "__main__":
    main()
