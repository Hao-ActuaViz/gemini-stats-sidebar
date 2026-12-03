#!/usr/bin/env python3
"""Generate exact 16x16, 48x48, and 128x128 RGBA PNG icons in Antigravity blue using stdlib only."""

import os
import struct
import zlib


def write_png(path, width, height, rgba_rows):
    def chunk(tag, data):
        body = tag + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    raw = b"".join(b"\x00" + row for row in rgba_rows)
    idat = zlib.compress(raw, 9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(png)


def lerp(a, b, t):
    return int(round(a + (b - a) * t))


def render_icon(size):
    margin = size * 0.08
    r = size * 0.22
    x0, y0 = margin, margin
    x1, y1 = size - margin, size - margin

    # Three ascending chart bars inside the rounded square (in normalized coordinates)
    bars = [
        (0.24, 0.52, 0.36, 0.76, (158, 192, 255, 255)),
        (0.44, 0.36, 0.56, 0.76, (219, 232, 255, 255)),
        (0.64, 0.24, 0.76, 0.76, (255, 255, 255, 255)),
    ]

    rows = []
    for py in range(size):
        row = bytearray()
        ny = (py + 0.5) / size
        for px in range(size):
            nx = (px + 0.5) / size
            # Rounded-rect signed distance check
            cx = max(x0 + r, min(x1 - r, px + 0.5))
            cy = max(y0 + r, min(y1 - r, py + 0.5))
            dx = (px + 0.5) - cx
            dy = (py + 0.5) - cy
            dist = (dx * dx + dy * dy) ** 0.5 - r
            if dist > 0.5:
                row.extend((0, 0, 0, 0))
                continue

            alpha = 255 if dist < -0.5 else int(round(255 * (0.5 - dist)))
            t = max(0.0, min(1.0, (nx + ny) * 0.5))
            cr = lerp(58, 29, t)
            cg = lerp(111, 67, t)
            cb = lerp(247, 184, t)

            for bx0, by0, bx1, by1, bcol in bars:
                if bx0 <= nx <= bx1 and by0 <= ny <= by1:
                    cr, cg, cb, _ = bcol
                    break

            row.extend((cr, cg, cb, alpha))
        rows.append(bytes(row))
    return rows


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out_dir = os.path.join(root, "chrome-extension", "icons")
    for size in (16, 48, 128):
        rows = render_icon(size)
        path = os.path.join(out_dir, f"icon-{size}.png")
        write_png(path, size, size, rows)
        print(f"wrote {path} ({size}x{size})")


if __name__ == "__main__":
    main()
