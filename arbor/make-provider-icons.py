"""Writes Arbor's provider icons (assets/icons/providers/*.svg): a coloured disc with a short mark.

They are plain shapes and letters, not the providers' logos. Run from the repo root:
    python arbor/make-provider-icons.py
"""
from pathlib import Path

OUT = Path("apps/vscode/assets/icons/providers")

# family: (colour, mark). A mark is SVG drawn in white on a 16x16 disc.
LETTER = '<text x="8" y="11.4" font-family="Segoe UI, Helvetica, Arial, sans-serif" font-size="{size}" font-weight="700" text-anchor="middle" fill="#fff">{text}</text>'
ICONS = {
    # An eight-ray star.
    "claude": ("#D97757", '<g stroke="#fff" stroke-width="1.6" stroke-linecap="round"><path d="M8 3.6v8.8M3.6 8h8.8M4.9 4.9l6.2 6.2M11.1 4.9l-6.2 6.2"/></g>'),
    # Two arrows that cross: a router.
    "openrouter": ("#6467F2", '<g fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3.8 5.5h5.5l-1.6-1.6M12.2 10.5H6.7l1.6 1.6"/></g>'),
    # A small house: this computer or the home network.
    "local": ("#2E9E4F", '<path d="M8 3.6 3.7 7.4h1.2v4.6h2.3V9.3h1.6V12h2.3V7.4h1.2Z" fill="#fff"/>'),
    "openai": ("#10A37F", '<path d="M8 3.4 12 5.7v4.6L8 12.6 4 10.3V5.7Z" fill="none" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>'),
    # A four-point star.
    "gemini": ("#3B78E7", '<path d="M8 3.2C8.4 6 10 7.6 12.8 8 10 8.4 8.4 10 8 12.8 7.6 10 6 8.4 3.2 8 6 7.6 7.6 6 8 3.2Z" fill="#fff"/>'),
    "cline": ("#C99A06", LETTER.format(size=8.5, text="C")),
    # Four tiles: a server that does chat, pictures, speech and video.
    "omni": ("#0E8FA3", '<g fill="#fff"><rect x="4.2" y="4.2" width="3.3" height="3.3" rx=".8"/><rect x="8.5" y="4.2" width="3.3" height="3.3" rx=".8"/><rect x="4.2" y="8.5" width="3.3" height="3.3" rx=".8"/><rect x="8.5" y="8.5" width="3.3" height="3.3" rx=".8"/></g>'),
    # A cloud: any other provider on the internet.
    "cloud": ("#6B7280", '<path d="M5.2 11.6a2.2 2.2 0 0 1-.3-4.4 3.1 3.1 0 0 1 6-.5 2.5 2.5 0 0 1 .4 4.9Z" fill="#fff"/>'),
}

OUT.mkdir(parents=True, exist_ok=True)
for family, (colour, mark) in ICONS.items():
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16">'
        f'<circle cx="8" cy="8" r="7.5" fill="{colour}"/>{mark}</svg>\n'
    )
    with open(OUT / f"{family}.svg", "w", encoding="utf-8", newline="\n") as out:
        out.write(svg)
print(f"wrote {len(ICONS)} icons to {OUT}")
