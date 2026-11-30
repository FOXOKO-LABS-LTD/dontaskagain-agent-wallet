#!/usr/bin/env python3
"""Contact sheet of the icons (and avatars, when an avatar HTML is given) at 16, 20, 24, 32, 48 px and big, light and
dark ground, rendered by a headless Chromium (one process at a time, nice).
Usage: sheet.py <chrome-binary> <out.png> <svg>...  (DPR=2 for a zoomed sheet)"""
import os
import subprocess
import sys
import tempfile

CH, OUT, FILES = sys.argv[1], os.path.abspath(sys.argv[2]), [os.path.abspath(f) for f in sys.argv[3:]]
SIZES = [16, 20, 24, 32, 48, 96]
GROUNDS = [("#FAF7EF", "#292936"), ("#1d1d25", "#EDEAE3")]  # kit paper / dark paper


def html():
    rows = []
    for bg, fg in GROUNDS:
        rows.append(f"<div style='background:{bg};color:{fg};padding:12px 16px'>")
        for f in FILES:
            cells = "".join(f"<img src='file://{f}' style='width:{s}px;height:{s}px;margin-right:14px;vertical-align:middle'>" for s in SIZES)
            rows.append(f"<div style='height:104px;display:flex;align-items:center'><span style='width:120px;font:12px sans-serif'>"
                        f"{os.path.basename(f)[:-4]}</span>{cells}</div>")
        rows.append("</div>")
    return "<html><body style='margin:0'>" + "".join(rows) + "</body></html>"


with tempfile.TemporaryDirectory() as d:
    p = os.path.join(d, "s.html")
    open(p, "w").write(html())
    h = len(FILES) * 104 * 2 + 48
    subprocess.run(["nice", "-n", "10", CH, "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--allow-file-access-from-files",
                    f"--force-device-scale-factor={os.environ.get('DPR', '1')}", f"--window-size=560,{h}",
                    f"--screenshot={OUT}", f"file://{p}"], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
print(OUT)
