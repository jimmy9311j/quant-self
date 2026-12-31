# -*- coding: utf-8 -*-
"""生成 App 图标（各密度 mipmap PNG）。运行：venv\Scripts\python.exe scripts\make_icon.py"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
# 背景圆角方块
d.rounded_rectangle([40, 40, S - 40, S - 40], radius=210, fill=(13, 20, 34, 255))
d.rounded_rectangle([40, 40, S - 40, S - 40], radius=210, outline=(240, 185, 11, 255), width=18)
# K 线柱
candles = [(220, 560, 360, 200, (52, 199, 89)), (340, 500, 470, 150, (52, 199, 89)), (460, 540, 600, 260, (234, 57, 67)),
           (580, 430, 700, 120, (52, 199, 89)), (700, 360, 820, 60, (52, 199, 89))]
for x, y1, y2, w, col in [(c[0], c[1], c[2], c[3], c[4]) for c in candles]:
    pass
for cx, top, bottom, body_w, col in candles:
    pass
body = [(250, 330, 330, 620, (52, 199, 89)), (370, 280, 450, 560, (52, 199, 89)), (490, 360, 570, 640, (234, 57, 67)),
        (610, 240, 690, 480, (52, 199, 89)), (730, 170, 810, 420, (52, 199, 89))]
for bx, top, right, bottom, col in body:
    mid = (bx + right) // 2
    d.line([(mid, top - 70 if top > 200 else 90), (mid, bottom + 50)], fill=col, width=14)
    d.rounded_rectangle([bx, top, right, bottom], radius=18, fill=col)
# 顶部文字 "量"
try:
    font = ImageFont.truetype(r"C:\Windows\Fonts\msyhbd.ttc", 300)
    d.text((S // 2, 300), "量化", font=font, fill=(240, 185, 11, 255), anchor="mm")
except Exception as e:
    print("font warn", e)

for name, px in SIZES.items():
    out_dir = os.path.join(ROOT, "app", "res", "mipmap-" + name)
    os.makedirs(out_dir, exist_ok=True)
    img.resize((px, px), Image.LANCZOS).save(os.path.join(out_dir, "ic_launcher.png"))
    print("wrote", name, px)
