"""Render BlockRank's verified scan JSON to a PNG to attach to an iMessage."""
import json
import sys
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


POSITIONS = {
    "NW": "Northwest", "N": "North", "NE": "Northeast",
    "W": "West", "Shop": "At the shop", "E": "East",
    "SW": "Southwest", "S": "South", "SE": "Southeast",
}
INK = "#183C33"
MUTED = "#536259"


@lru_cache(maxsize=None)
def font(size, bold=False):
    for face in (("DejaVuSans-Bold.ttf", "Arial Bold.ttf") if bold else
                 ("DejaVuSans.ttf", "Arial.ttf")):
        try:
            return ImageFont.truetype(face, size)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def fit(text, face, width):
    text = " ".join(str(text).split())
    if face.getlength(text) <= width:
        return text
    while text and face.getlength(text + "…") > width:
        text = text[:-1]
    return text.rstrip() + "…"


def draw_card(scan, output):
    pins = {p["pos"]: p for p in scan["points"]}
    if len(scan["points"]) != 9 or pins.keys() != POSITIONS.keys():
        raise ValueError("Expected nine distinct positions in the scan.")
    image = Image.new("RGB", (900, 1080), "#FAF8F1")
    draw = ImageDraw.Draw(image)

    def label(x, y, content, size, color=INK, bold=False, width=804):
        face = font(size, bold)
        draw.text((x, y), fit(content, face, width), fill=color, font=face, anchor="lm")

    dates = sorted({p["timestamp"][:10] for p in pins.values() if p.get("timestamp")})
    date = " – ".join(dict.fromkeys([dates[0], dates[-1]])) if dates else ""
    label(46, 58, "BlockRank", 34, bold=True)
    draw.text((854, 58), date, fill=MUTED, font=font(23), anchor="rm")
    draw.line((46, 103, 854, 103), fill="#BDC7BD", width=2)
    label(46, 162, scan["business"], 53, bold=True)
    label(46, 234, f'Google Maps rank for “{scan["keyword"]}”', 34)
    label(46, 288, "Five results at each search location", 26, MUTED)

    for index, (pos, name) in enumerate(POSITIONS.items()):
        x, y = 46 + index % 3 * 274, 337 + index // 3 * 184
        p = pins[pos]
        checked, rank = p["checked"], p["rank"]
        bg, fg = ("#E9E7E0", "#50564E")
        if checked and rank is not None:
            bg, fg = ("#DDEDE3", "#165840") if rank <= 3 else ("#FBE9CA", "#774709")
        draw.rounded_rectangle((x, y, x+258, y+167), 16, fill=bg,
                               outline=INK if pos == "Shop" else None, width=3)
        label(x+14, y+26, name, 23, fg, width=231)
        if checked and rank is not None:
            label(x+14, y+77, f"#{rank}", 52, fg, True, 231)
        else:
            label(x+14, y+75, "Outside top 5" if checked else "Unverified", 26, fg, True, 231)
        first = next((h["title"] for h in p["items"] if h.get("rank") == 1), "")
        if checked and first and rank != 1:
            face = font(19)
            words = ("#1 " + first).split()
            line = words.pop(0)
            while words and face.getlength(line + " " + words[0]) <= 231:
                line += " " + words.pop(0)
            label(x+14, y+116, line, 19, fg, width=231)
            if words:
                label(x+14, y+140, " ".join(words), 19, fg, width=231)

    checked = sum(p["checked"] for p in pins.values())
    top = sum(p["rank"] in (1, 2, 3) for p in pins.values() if p["checked"])
    label(46, 939, f"Top three at {top} of {checked} checked locations" if checked else
          "No search locations verified", 32, bold=True)
    label(46, 995, "North up  ·  ½ mile between adjacent points", 24, MUTED)
    label(46, 1036, "Google Maps observations via DataForSEO on Monid", 21, MUTED)
    image.save(output, format="PNG", optimize=True)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: python3 rankcard.py scan.json card.png")
    draw_card(json.loads(Path(sys.argv[1]).read_text(encoding="utf-8")), sys.argv[2])
