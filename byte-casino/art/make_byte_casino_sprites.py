from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont


OUT = Path("sprites")


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    candidates = [
        r"C:\Windows\Fonts\seguisb.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\calibrib.ttf" if bold else r"C:\Windows\Fonts\calibri.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def save(img: Image.Image, name: str) -> None:
    path = OUT / name
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)


def rounded_mask(size: tuple[int, int], radius: int) -> Image.Image:
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius, fill=255)
    return mask


def vertical_gradient(size: tuple[int, int], top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    w, h = size
    img = Image.new("RGBA", size)
    px = img.load()
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(top[0] * (1 - t) + bottom[0] * t)
        g = int(top[1] * (1 - t) + bottom[1] * t)
        b = int(top[2] * (1 - t) + bottom[2] * t)
        for x in range(w):
            px[x, y] = (r, g, b, 255)
    return img


def text_center(draw: ImageDraw.ImageDraw, box: tuple[int, int, int, int], text: str, fnt, fill) -> None:
    bb = draw.textbbox((0, 0), text, font=fnt)
    x = box[0] + (box[2] - box[0] - (bb[2] - bb[0])) / 2
    y = box[1] + (box[3] - box[1] - (bb[3] - bb[1])) / 2 - bb[1]
    draw.text((x, y), text, font=fnt, fill=fill)


def shadowed_subject(size: tuple[int, int], blur: int = 10) -> Image.Image:
    base = Image.new("RGBA", size, (0, 0, 0, 0))
    sh = Image.new("RGBA", size, (0, 0, 0, 0))
    d = ImageDraw.Draw(sh)
    w, h = size
    d.ellipse((w * 0.15, h * 0.78, w * 0.85, h * 0.92), fill=(0, 0, 0, 78))
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    base.alpha_composite(sh)
    return base


def make_card_back() -> None:
    w, h = 140, 196
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mask = rounded_mask((w, h), 16)
    card = vertical_gradient((w, h), (20, 61, 51), (12, 28, 42))
    card.putalpha(mask)
    img.alpha_composite(card)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((5, 5, w - 6, h - 6), 14, outline=(231, 198, 107, 255), width=4)
    d.rounded_rectangle((14, 14, w - 15, h - 15), 10, outline=(185, 151, 74, 190), width=2)
    for y in range(34, h - 30, 18):
        for x in range(26, w - 20, 18):
            d.ellipse((x - 1, y - 1, x + 2, y + 2), fill=(231, 198, 107, 110))
    d.ellipse((40, 67, 100, 127), fill=(10, 22, 17, 180), outline=(231, 198, 107, 245), width=3)
    text_center(d, (40, 65, 100, 124), "B", font(46, True), (244, 239, 226, 255))
    d.rectangle((68, 71, 73, 121), fill=(231, 198, 107, 220))
    save(img, "card-back.png")


def make_felt_bg() -> None:
    w, h = 1280, 800
    img = vertical_gradient((w, h), (28, 84, 64), (12, 36, 28))
    px = img.load()
    cx, cy = w / 2, h / 2
    for y in range(h):
        for x in range(w):
            dx = (x - cx) / (w / 2)
            dy = (y - cy) / (h / 2)
            vignette = min(1.0, (dx * dx + dy * dy) * 0.55)
            noise = ((x * 17 + y * 31) % 13) - 6
            r, g, b, a = px[x, y]
            px[x, y] = (
                max(0, int(r * (1 - vignette * 0.42) + noise * 0.45)),
                max(0, int(g * (1 - vignette * 0.42) + noise * 0.35)),
                max(0, int(b * (1 - vignette * 0.42) + noise * 0.25)),
                a,
            )
    d = ImageDraw.Draw(img, "RGBA")
    d.arc((210, 56, 1070, 520), 190, 350, fill=(231, 198, 107, 115), width=7)
    d.arc((240, 86, 1040, 500), 192, 348, fill=(185, 151, 74, 90), width=2)
    d.ellipse((540, 105, 740, 160), outline=(231, 198, 107, 55), width=2)
    save(img, "felt-bg.png")


def make_chip(value: int, color: tuple[int, int, int]) -> None:
    size = 96
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    sh = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse((12, 20, 84, 86), fill=(0, 0, 0, 80))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(5)))
    d = ImageDraw.Draw(img)
    d.ellipse((10, 8, 86, 78), fill=(*color, 255), outline=(244, 239, 226, 235), width=3)
    d.ellipse((22, 19, 74, 67), fill=(244, 239, 226, 245), outline=(20, 32, 29, 130), width=2)
    d.ellipse((32, 28, 64, 58), fill=(*color, 255))
    cx, cy = 48, 43
    for i in range(12):
        ang = math.tau * i / 12
        x = cx + math.cos(ang) * 34
        y = cy + math.sin(ang) * 31
        d.rounded_rectangle((x - 3, y - 8, x + 3, y + 8), 2, fill=(244, 239, 226, 230))
    text_center(d, (27, 26, 69, 60), str(value), font(22 if value < 100 else 18, True), (10, 22, 17, 255))
    save(img, f"chip-{value}.png")


def make_die(n: int) -> None:
    img = Image.new("RGBA", (96, 96), (0, 0, 0, 0))
    sh = Image.new("RGBA", (96, 96), (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((15, 17, 83, 85), 13, fill=(0, 0, 0, 70))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(5)))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((12, 10, 80, 78), 13, fill=(248, 245, 235, 255), outline=(202, 190, 170, 255), width=2)
    d.arc((18, 16, 76, 74), 205, 315, fill=(255, 255, 255, 150), width=4)
    spots = {
        1: [(46, 44)],
        2: [(31, 29), (61, 59)],
        3: [(31, 29), (46, 44), (61, 59)],
        4: [(31, 29), (61, 29), (31, 59), (61, 59)],
        5: [(31, 29), (61, 29), (46, 44), (31, 59), (61, 59)],
        6: [(31, 27), (61, 27), (31, 44), (61, 44), (31, 61), (61, 61)],
    }
    for x, y in spots[n]:
        d.ellipse((x - 5, y - 5, x + 5, y + 5), fill=(20, 32, 29, 255))
    save(img, f"die-{n}.png")


def make_token() -> None:
    img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    sh = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    ImageDraw.Draw(sh).ellipse((8, 10, 58, 60), fill=(0, 0, 0, 75))
    img.alpha_composite(sh.filter(ImageFilter.GaussianBlur(4)))
    d = ImageDraw.Draw(img)
    d.ellipse((6, 4, 58, 56), fill=(231, 198, 107, 255), outline=(114, 85, 32, 255), width=2)
    d.ellipse((13, 11, 51, 49), fill=(185, 151, 74, 255), outline=(255, 236, 151, 230), width=2)
    d.ellipse((21, 19, 43, 41), fill=(244, 239, 226, 235))
    text_center(d, (17, 13, 47, 45), "C", font(25, True), (12, 36, 28, 255))
    save(img, "cycles-token.png")


def make_uno_back() -> None:
    w, h = 156, 224
    img = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    card = vertical_gradient((w, h), (18, 20, 24), (7, 8, 11))
    card.putalpha(rounded_mask((w, h), 18))
    img.alpha_composite(card)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((5, 5, w - 6, h - 6), 16, outline=(244, 239, 226, 220), width=3)
    d.ellipse((23, 61, 133, 163), fill=(210, 40, 38, 255), outline=(255, 201, 80, 255), width=4)
    txt = Image.new("RGBA", (120, 60), (0, 0, 0, 0))
    td = ImageDraw.Draw(txt)
    td.text((5, 0), "UNO", font=font(45, True), fill=(255, 236, 151, 255), stroke_width=2, stroke_fill=(255, 255, 255, 210))
    txt = txt.rotate(-17, expand=True, resample=Image.Resampling.BICUBIC)
    img.alpha_composite(txt, (18, 82))
    save(img, "uno-back.png")


SUIT_SYMBOLS = {"S": "♠", "H": "♥", "D": "♦", "C": "♣"}
SUIT_COLORS = {"S": (28, 37, 48), "C": (28, 37, 48), "H": (192, 57, 43), "D": (192, 57, 43)}


def draw_suit(draw: ImageDraw.ImageDraw, center: tuple[int, int], suit: str, size: int, fill=None) -> None:
    fill = fill or (*SUIT_COLORS[suit], 255)
    fnt = font(size, True)
    symbol = SUIT_SYMBOLS[suit]
    bb = draw.textbbox((0, 0), symbol, font=fnt)
    draw.text((center[0] - (bb[2] - bb[0]) / 2, center[1] - (bb[3] - bb[1]) / 2 - bb[1]), symbol, font=fnt, fill=fill)


def draw_card_index(img: Image.Image, draw: ImageDraw.ImageDraw, rank: str, suit: str) -> None:
    color = (*SUIT_COLORS[suit], 255)
    rank_size = 26 if rank != "10" else 21
    draw.text((12, 9), rank, font=font(rank_size, True), fill=color)
    draw_suit(draw, (24, 47), suit, 21, color)
    # Bottom-right mirrored index is decorative; top-left stays the gameplay read.
    layer = Image.new("RGBA", (42, 58), (0, 0, 0, 0))
    ld = ImageDraw.Draw(layer)
    ld.text((4, 0), rank, font=font(rank_size, True), fill=color)
    draw_suit(ld, (16, 38), suit, 21, color)
    layer = layer.rotate(180)
    img.alpha_composite(layer, (94, 128))


def pip_positions(count: int) -> list[tuple[int, int]]:
    positions = {
        1: [(70, 98)],
        2: [(70, 66), (70, 130)],
        3: [(70, 58), (70, 98), (70, 138)],
        4: [(50, 63), (90, 63), (50, 133), (90, 133)],
        5: [(50, 60), (90, 60), (70, 98), (50, 136), (90, 136)],
        6: [(50, 57), (90, 57), (50, 98), (90, 98), (50, 139), (90, 139)],
        7: [(50, 53), (90, 53), (70, 78), (50, 102), (90, 102), (50, 143), (90, 143)],
        8: [(50, 51), (90, 51), (70, 75), (50, 97), (90, 97), (70, 121), (50, 145), (90, 145)],
        9: [(48, 51), (92, 51), (48, 80), (92, 80), (70, 98), (48, 116), (92, 116), (48, 145), (92, 145)],
        10: [(48, 49), (92, 49), (70, 69), (48, 88), (92, 88), (48, 108), (92, 108), (70, 127), (48, 147), (92, 147)],
    }
    return positions[count]


def make_number_card(rank: str, suit: str) -> None:
    img = Image.new("RGBA", (140, 196), (0, 0, 0, 0))
    card = vertical_gradient((140, 196), (250, 248, 240), (242, 236, 222))
    card.putalpha(rounded_mask((140, 196), 15))
    img.alpha_composite(card)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((4, 4, 135, 191), 14, outline=(28, 37, 48, 210), width=2)
    d.rounded_rectangle((8, 8, 131, 187), 11, outline=(231, 198, 107, 125), width=2)
    draw_card_index(img, d, rank, suit)
    count = 1 if rank == "A" else int(rank)
    size = 54 if rank == "A" else 29
    for pos in pip_positions(count):
        draw_suit(d, pos, suit, size)
    save(img, f"cards/card-{rank}{suit}.png")


def make_court_card(rank: str, suit: str) -> None:
    img = Image.new("RGBA", (140, 196), (0, 0, 0, 0))
    card = vertical_gradient((140, 196), (250, 248, 240), (242, 236, 222))
    card.putalpha(rounded_mask((140, 196), 15))
    img.alpha_composite(card)
    d = ImageDraw.Draw(img)
    color = (*SUIT_COLORS[suit], 255)
    d.rounded_rectangle((4, 4, 135, 191), 14, outline=(28, 37, 48, 210), width=2)
    d.rounded_rectangle((8, 8, 131, 187), 11, outline=(231, 198, 107, 125), width=2)
    draw_card_index(img, d, rank, suit)
    panel_color = {
        "J": (32, 73, 61, 255),
        "Q": (129, 86, 201, 255),
        "K": (183, 32, 43, 255),
    }[rank]
    d.rounded_rectangle((38, 50, 102, 146), 12, fill=panel_color, outline=(231, 198, 107, 210), width=2)
    d.ellipse((50, 60, 90, 100), fill=(210, 152, 108, 255), outline=(84, 50, 33, 180), width=2)
    if rank == "J":
        d.rounded_rectangle((44, 48, 96, 62), 6, fill=(28, 37, 48, 255))
        d.line((69, 101, 50, 138), fill=(244, 239, 226, 255), width=6)
        d.line((71, 101, 92, 138), fill=(244, 239, 226, 255), width=6)
    elif rank == "Q":
        d.polygon([(50, 64), (60, 48), (70, 64), (80, 48), (90, 64)], fill=(231, 198, 107, 255))
        d.ellipse((57, 110, 83, 136), outline=(244, 239, 226, 255), width=5)
    else:
        d.polygon([(48, 64), (58, 46), (70, 64), (82, 46), (92, 64)], fill=(231, 198, 107, 255))
        d.rectangle((58, 108, 82, 138), fill=(244, 239, 226, 255))
        d.polygon([(70, 96), (58, 120), (82, 120)], fill=(231, 198, 107, 255))
    d.arc((58, 78, 82, 94), 10, 170, fill=(84, 50, 33, 255), width=2)
    draw_suit(d, (70, 162), suit, 28, color)
    save(img, f"cards/card-{rank}{suit}.png")


def make_deck() -> None:
    for suit in ["S", "H", "D", "C"]:
        for rank in ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10"]:
            make_number_card(rank, suit)
        for rank in ["J", "Q", "K"]:
            make_court_card(rank, suit)


def make_tile(name: str, label: str, accent: tuple[int, int, int]) -> None:
    img = Image.new("RGBA", (256, 256), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((10, 10, 246, 246), 28, fill=(20, 64, 49, 255), outline=(231, 198, 107, 230), width=5)
    d.ellipse((38, 54, 218, 206), fill=(*accent, 210), outline=(244, 239, 226, 225), width=4)
    if name == "tile-blackjack.png":
        d.rounded_rectangle((66, 50, 145, 166), 10, fill=(247, 244, 236, 255), outline=(28, 37, 48, 255), width=3)
        d.rounded_rectangle((103, 67, 182, 183), 10, fill=(247, 244, 236, 255), outline=(28, 37, 48, 255), width=3)
        d.text((83, 66), "A", font=font(42, True), fill=(28, 37, 48, 255))
        d.text((123, 83), "21", font=font(36, True), fill=(192, 57, 43, 255))
        d.text((122, 118), "S", font=font(44, True), fill=(28, 37, 48, 255))
    elif name == "tile-uno.png":
        for off, col in [(-34, (210, 40, 38)), (0, (43, 93, 190)), (34, (236, 190, 61))]:
            d.rounded_rectangle((88 + off, 52, 154 + off, 178), 12, fill=(*col, 255), outline=(244, 239, 226, 220), width=3)
        d.text((80, 96), "UNO", font=font(44, True), fill=(255, 255, 255, 255), stroke_width=2, stroke_fill=(20, 20, 20, 255))
    elif name == "tile-craps.png":
        for ox, oy, n in [(58, 68, 5), (123, 91, 2)]:
            d.rounded_rectangle((ox, oy, ox + 70, oy + 70), 11, fill=(248, 245, 235, 255), outline=(202, 190, 170, 255), width=2)
            for px, py in [(22, 22), (48, 22), (35, 35), (22, 48), (48, 48)][:n]:
                d.ellipse((ox + px - 5, oy + py - 5, ox + px + 5, oy + py + 5), fill=(20, 32, 29, 255))
    else:
        d.text((83, 51), "N", font=font(118, True), fill=(244, 239, 226, 255), stroke_width=3, stroke_fill=(20, 32, 29, 255))
        d.rectangle((60, 170, 196, 186), fill=(244, 239, 226, 235))
    d.text((34, 207), label, font=font(25, True), fill=(244, 239, 226, 255))
    save(img, name)


def make_craps_felt() -> None:
    img = vertical_gradient((820, 520), (28, 84, 64), (12, 36, 28))
    d = ImageDraw.Draw(img, "RGBA")
    d.rounded_rectangle((22, 22, 798, 498), 32, outline=(231, 198, 107, 150), width=5)
    d.line((70, 120, 750, 120), fill=(231, 198, 107, 80), width=3)
    d.line((70, 260, 750, 260), fill=(231, 198, 107, 75), width=3)
    d.line((210, 120, 210, 430), fill=(231, 198, 107, 70), width=3)
    d.line((410, 120, 410, 430), fill=(231, 198, 107, 70), width=3)
    d.line((610, 120, 610, 430), fill=(231, 198, 107, 70), width=3)
    d.text((290, 52), "BYTE CRAPS", font=font(48, True), fill=(231, 198, 107, 145))
    save(img, "craps-felt.png")


def make_dealer(name: str, mood: str) -> None:
    img = shadowed_subject((300, 340))
    d = ImageDraw.Draw(img)
    # Body
    d.rounded_rectangle((88, 178, 212, 324), 28, fill=(18, 48, 42, 255), outline=(231, 198, 107, 160), width=3)
    d.polygon([(105, 182), (148, 322), (88, 322)], fill=(32, 73, 61, 255))
    d.polygon([(195, 182), (152, 322), (212, 322)], fill=(32, 73, 61, 255))
    d.polygon([(124, 182), (176, 182), (158, 254), (142, 254)], fill=(244, 239, 226, 255))
    d.polygon([(132, 206), (150, 194), (168, 206), (150, 221)], fill=(183, 32, 43, 255))
    # Neck and head
    d.rounded_rectangle((130, 142, 170, 187), 12, fill=(190, 132, 90, 255))
    d.ellipse((90, 42, 210, 170), fill=(210, 152, 108, 255), outline=(84, 50, 33, 210), width=3)
    d.arc((110, 18, 190, 78), 180, 360, fill=(28, 37, 48, 255), width=16)
    d.rounded_rectangle((92, 42, 208, 69), 11, fill=(28, 37, 48, 255))
    d.rounded_rectangle((118, 34, 182, 52), 8, fill=(231, 198, 107, 255))
    d.text((137, 30), "B", font=font(23, True), fill=(12, 36, 28, 255))
    # Face
    eye_y = 103
    d.ellipse((119, eye_y, 130, eye_y + 10), fill=(20, 32, 29, 255))
    d.ellipse((170, eye_y, 181, eye_y + 10), fill=(20, 32, 29, 255))
    if mood == "lose":
        d.line((115, 98, 132, 94), fill=(20, 32, 29, 255), width=3)
        d.line((168, 94, 185, 98), fill=(20, 32, 29, 255), width=3)
        d.arc((124, 120, 178, 151), 8, 172, fill=(105, 39, 37, 255), width=4)
        d.line((213, 73, 248, 55), fill=(231, 198, 107, 255), width=5)
    elif mood == "blackjack":
        d.arc((120, 119, 180, 160), 0, 180, fill=(105, 39, 37, 255), width=5)
        d.polygon([(64, 45), (72, 62), (91, 62), (76, 74), (82, 92), (64, 80), (48, 92), (54, 74), (39, 62), (58, 62)], fill=(231, 198, 107, 230))
    elif mood == "win":
        d.arc((122, 119, 178, 150), 12, 168, fill=(105, 39, 37, 255), width=4)
        d.line((55, 205, 100, 176), fill=(210, 152, 108, 255), width=15)
        d.ellipse((39, 193, 65, 219), fill=(210, 152, 108, 255))
    else:
        d.arc((125, 121, 175, 145), 12, 168, fill=(105, 39, 37, 255), width=4)
    # Arms and cards
    d.line((88, 218, 36, 254), fill=(210, 152, 108, 255), width=16)
    d.line((212, 218, 264, 254), fill=(210, 152, 108, 255), width=16)
    d.rounded_rectangle((43, 238, 78, 286), 5, fill=(247, 244, 236, 255), outline=(28, 37, 48, 255), width=2)
    d.rounded_rectangle((222, 238, 257, 286), 5, fill=(247, 244, 236, 255), outline=(28, 37, 48, 255), width=2)
    d.text((51, 244), "A", font=font(18, True), fill=(192, 57, 43, 255))
    d.text((230, 244), "K", font=font(18, True), fill=(28, 37, 48, 255))
    save(img, name)


def main() -> None:
    OUT.mkdir(exist_ok=True)
    make_card_back()
    make_felt_bg()
    for value, color in {
        5: (210, 75, 75),
        25: (58, 165, 100),
        100: (43, 47, 54),
        500: (129, 86, 201),
    }.items():
        make_chip(value, color)
    make_dealer("dealer-idle.png", "idle")
    make_dealer("dealer-win.png", "win")
    make_dealer("dealer-lose.png", "lose")
    make_dealer("dealer-blackjack.png", "blackjack")
    for n in range(1, 7):
        make_die(n)
    make_token()
    make_uno_back()
    make_tile("tile-blackjack.png", "Blackjack", (18, 48, 42))
    make_tile("tile-uno.png", "Uno", (210, 40, 38))
    make_tile("tile-craps.png", "Craps", (231, 198, 107))
    make_tile("tile-chess.png", "Chess", (28, 37, 48))
    make_craps_felt()
    make_deck()


if __name__ == "__main__":
    main()
