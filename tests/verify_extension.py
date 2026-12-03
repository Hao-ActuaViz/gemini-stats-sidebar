#!/usr/bin/env python3
"""Verify Chrome MV3 extension compliance against chrome-extensions skill checklist."""

import json
import os
import re
import struct
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXT = os.path.join(ROOT, "chrome-extension")


def read_png_size(path):
    with open(path, "rb") as fh:
        data = fh.read(24)
    assert data[:8] == b"\x89PNG\r\n\x1a\n", f"{path} is not a valid PNG"
    assert data[12:16] == b"IHDR", f"{path} missing IHDR"
    return struct.unpack(">II", data[16:24])


def main():
    manifest_path = os.path.join(EXT, "manifest.json")
    with open(manifest_path, encoding="utf-8") as fh:
        manifest = json.load(fh)

    assert manifest["manifest_version"] == 3, "Must be MV3"
    assert "sidePanel" in manifest.get("permissions", []), "sidePanel permission missing"
    assert "tabs" in manifest.get("permissions", []), "tabs permission missing"
    assert manifest.get("side_panel", {}).get("default_path"), "side_panel.default_path missing"
    assert "action" in manifest, "action key required"
    assert "default_popup" not in manifest["action"], "Must omit default_popup when using openPanelOnActionClick"

    for size_str, rel_path in manifest.get("icons", {}).items():
        full = os.path.join(EXT, rel_path)
        assert os.path.isfile(full), f"Missing icon: {full}"
        w, h = read_png_size(full)
        expected = int(size_str)
        assert (w, h) == (expected, expected), f"{rel_path} is {w}x{h}, expected {expected}x{expected}"

    sw_path = os.path.join(EXT, manifest["background"]["service_worker"])
    with open(sw_path, encoding="utf-8") as fh:
        sw = fh.read()
    assert "openPanelOnActionClick" in sw, "Missing openPanelOnActionClick"
    assert "openPanelOnActionIconClick" not in sw, "Forbidden openPanelOnActionIconClick typo"
    assert ".then(" not in sw, "Avoid .then() chains in service worker"
    assert "return true" in sw, "onMessage async listener must return true"

    html_path = os.path.join(EXT, manifest["side_panel"]["default_path"])
    with open(html_path, encoding="utf-8") as fh:
        html = fh.read()
    assert not re.search(r"<script(?![^>]*\bsrc=)[^>]*>", html, re.I), "Inline <script> forbidden in MV3 HTML"
    assert not re.search(r"\son[a-z]+\s*=", html, re.I), "Inline on* handler forbidden in MV3 HTML"

    sidepanel_js = os.path.join(EXT, "sidepanel", "sidepanel.js")
    assert os.path.isfile(sidepanel_js) and os.path.getsize(sidepanel_js) > 1000, "Built sidepanel.js missing"
    sidepanel_css = os.path.join(EXT, "sidepanel", "sidepanel.css")
    assert os.path.isfile(sidepanel_css) and os.path.getsize(sidepanel_css) > 200, "Built sidepanel.css missing"

    cws_path = os.path.join(ROOT, "CHROMEWEBSTORE.md")
    assert os.path.isfile(cws_path), "CHROMEWEBSTORE.md missing"

    print("Chrome MV3 extension audit PASSED.")


if __name__ == "__main__":
    main()
