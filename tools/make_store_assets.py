# -*- coding: utf-8 -*-
"""สร้างภาพสำหรับ Chrome Web Store — promo tile 440x280 + สกรีนช็อต 1280x800

รัน:  python tools/make_store_assets.py   (จากโฟลเดอร์ yt-dubber)
ต้องรัน tools/render_icons.mjs ก่อน เพื่อให้มี icons/icon128.png (วุ้นเขียว)
ออกมา: store/promo-440x280.png + store/screenshot-1280x800.png
"""
from PIL import Image, ImageDraw, ImageFont
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def make_promo():
    promo = Image.new("RGB", (440, 280), (16, 22, 18))
    pd = ImageDraw.Draw(promo)
    for y in range(280):  # ไล่เฉดเขียวเข้มบาง ๆ
        t = y / 280
        pd.line([(0, y), (440, y)], fill=(14 + int(10 * t), 24 + int(16 * t), 18 + int(12 * t)))

    jelly = Image.open(os.path.join(ROOT, "icons", "icon128.png")).convert("RGBA")
    jelly = jelly.resize((170, 170), Image.LANCZOS)
    promo.paste(jelly, (36, 55), jelly)

    font_path = next(
        (p for p in (r"C:\Windows\Fonts\leelawadee-ui.ttf", r"C:\Windows\Fonts\tahoma.ttf") if os.path.exists(p)),
        None,
    )
    if font_path:
        f1 = ImageFont.truetype(font_path, 36)
        f2 = ImageFont.truetype(font_path, 20)
        pd.text((232, 88), "วุ้นแปลภาษา", font=f1, fill=(255, 255, 255))
        pd.text((232, 142), "พากย์ YouTube เป็นภาษาของคุณ", font=f2, fill=(150, 214, 165))
        pd.text((232, 172), "ฟรี ไม่ต้องมี API key", font=f2, fill=(140, 148, 142))

    out = os.path.join(ROOT, "store", "promo-440x280.png")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    promo.save(out)
    print("promo ok:", out)


def make_screenshot():
    """ยืดภาพ e2e 1264x765 → กว้าง 1280 แล้ว pad ขาวเป็น 1280x800 (ขอบหน้า mock เป็นสีขาว)"""
    src = Image.open(os.path.join(ROOT, "tests", "shot-e2e-mock.png")).convert("RGB")
    scaled = src.resize((1280, 775), Image.LANCZOS)
    canvas = Image.new("RGB", (1280, 800), (255, 255, 255))
    canvas.paste(scaled, (0, 12))

    out = os.path.join(ROOT, "store", "screenshot-1280x800.png")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    canvas.save(out)
    print("screenshot ok:", out, canvas.size)


if __name__ == "__main__":
    make_promo()
    make_screenshot()
