"""
WCAG contrast check for the Unbox Love palette (pure Python, no dependencies).

Run:  python3 tests/contrast.py
Checks the colour pairs the stylesheet actually uses for text and controls.
Normal text needs 4.5:1, large text / graphics 3:1. Exits non-zero on failure.
Keep this list in sync with preview/css/styles.css when the palette changes.
"""
import sys


def lum(h):
    h = h.lstrip("#")
    r, g, b = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    f = lambda c: c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)


def ratio(a, b):
    hi, lo = sorted([lum(a), lum(b)], reverse=True)
    return (hi + 0.05) / (lo + 0.05)


CREAM, BLUSH, WHITE, MAROON = "#FFF8F1", "#FCE7EA", "#FFFFFF", "#8C2F4B"
PAIRS = [
    ("body text: ink on cream", "#4A2330", CREAM, 4.5),
    ("headings/links: maroon on cream", MAROON, CREAM, 4.5),
    ("headings: maroon on blush", MAROON, BLUSH, 4.5),
    ("muted text on cream", "#7C5A66", CREAM, 4.5),
    ("muted text on blush", "#7C5A66", BLUSH, 4.5),
    ("muted text on white", "#7C5A66", WHITE, 4.5),
    ("primary button: white on maroon", WHITE, MAROON, 4.5),
    ("primary button hover: white on dark maroon", WHITE, "#742340", 4.5),
    ("rose-ink text on cream", "#B03A5E", CREAM, 4.5),
    ("rose-ink text on blush", "#B03A5E", BLUSH, 4.5),
    ("rose-ink text on white", "#B03A5E", WHITE, 4.5),
    ("New badge / cart count: white on rose-ink", WHITE, "#B03A5E", 4.5),
    ("decorative rose headline accent (large) on blush", "#D4607E", BLUSH, 3.0),
    ("decorative rose (large) on cream", "#D4607E", CREAM, 3.0),
    ("icon/graphic rose on white (3:1)", "#D4607E", WHITE, 3.0),
    ("footer text on maroon", "#FFE3EA", MAROON, 4.5),
    ("footer small print on maroon", "#E8B6C3", MAROON, 4.5),
    ("announcement bar on maroon", "#FFE9EE", MAROON, 4.5),
    ("Instagram banner: white on gradient end", WHITE, "#B24A66", 4.5),
    ("error text on white", "#B3283D", WHITE, 4.5),
    ("error pill (sold out)", "#B3283D", "#F5DDE1", 4.5),
    ("in-stock pill", "#276B4D", "#E5F4EC", 4.5),
    ("low-stock pill", "#6A4A00", "#FFF3C9", 4.5),
    ("preview banner text", "#5B4300", "#FFF3C9", 4.5),
    ("warning text on white", "#A8602A", WHITE, 4.5),
    ("archived pill", "#6b5a60", "#ECE5E7", 4.5),
    ("admin n/a stat on white", "#8A6B76", WHITE, 4.5),
]

bad = 0
for name, fg, bg, need in PAIRS:
    r = ratio(fg, bg)
    ok = r >= need
    bad += not ok
    print(f"{'PASS' if ok else 'FAIL'} {r:5.2f}:1 (need {need})  {name}")
print(f"\n{len(PAIRS) - bad}/{len(PAIRS)} colour pairs pass")
sys.exit(1 if bad else 0)
