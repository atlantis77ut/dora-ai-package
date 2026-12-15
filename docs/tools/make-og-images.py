import sys
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H, S = 1200, 630, 2           # S: süper örnekleme çarpanı
FONT_B = r"C:\Windows\Fonts\segoeuib.ttf"
FONT_R = r"C:\Windows\Fonts\segoeui.ttf"
BG = (15, 20, 30)                # --bg
INK = (232, 237, 245)            # --ink
MUTED = (143, 155, 176)          # --muted
FAINT = (100, 112, 135)          # --faint
ACCENT = (76, 116, 255)          # --accent
GA, GB = (125, 211, 252), (167, 139, 250)   # --grad-a / --grad-b

T = {
    "tr": dict(l1="DORA & BDDK", l2="Uyum Platformu", tag="DORA uyumunu belgede bırakmayan, çalıştırılabilir çerçeve."),
    "en": dict(l1="DORA & BDDK", l2="Compliance Platform", tag="DORA compliance that doesn’t stay on paper — executable framework."),
}

def f(path, px): return ImageFont.truetype(path, px * S)

def glow(size, center, radius, color, alpha):
    layer = Image.new("RGBA", size, color + (0,))
    d = ImageDraw.Draw(layer)
    cx, cy = center
    d.ellipse([cx - radius, cy - radius, cx + radius, cy + radius], fill=color + (alpha,))
    return layer.filter(ImageFilter.GaussianBlur(radius * 0.55))

def make(lang, out):
    t = T[lang]
    img = Image.new("RGBA", (W * S, H * S), BG + (255,))
    img.alpha_composite(glow(img.size, (int(W * 0.88) * S, int(H * 0.08) * S), 330 * S, ACCENT, 120))
    img.alpha_composite(glow(img.size, (int(W * 0.05) * S, int(H * 1.02) * S), 300 * S, GB, 70))
    d = ImageDraw.Draw(img)
    X = 80 * S                    # sol kenar boşluğu (güvenli alan >= 60 px)

    # marka satırı: K işareti + ad
    my = 72 * S
    d.rounded_rectangle([X, my, X + 60 * S, my + 60 * S], radius=18 * S, fill=ACCENT)
    kf = f(FONT_B, 38)
    kb = d.textbbox((0, 0), "K", font=kf)
    d.text((X + 30 * S - (kb[0] + kb[2]) / 2, my + 30 * S - (kb[1] + kb[3]) / 2), "K", font=kf, fill=(255, 255, 255))
    d.text((X + 80 * S, my + 30 * S), "KontratBank DORA AI", font=f(FONT_B, 34), fill=INK, anchor="lm")

    # başlık: 1. satır gradyan, 2. satır beyaz
    hf = f(FONT_B, 104)
    y1 = 178 * S
    mask = Image.new("L", img.size, 0)
    ImageDraw.Draw(mask).text((X, y1), t["l1"], font=hf, fill=255)
    wtxt = d.textlength(t["l1"], font=hf)
    grad = Image.new("RGBA", img.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(grad)
    x0, x1 = int(X), int(X + wtxt)
    for x in range(x0, x1 + 1):
        k = (x - x0) / max(1, x1 - x0)
        col = tuple(int(GA[i] + (GB[i] - GA[i]) * k) for i in range(3)) + (255,)
        gd.line([(x, 0), (x, H * S)], fill=col)
    img.paste(grad, (0, 0), mask)
    d.text((X, y1 + 128 * S), t["l2"], font=hf, fill=INK)

    # konumlandırma satırı (siteden: hero başlığı); sığmazsa küçült
    maxw = (W - 80 - 80) * S
    px = 32
    while True:
        tf = f(FONT_R, px)
        if d.textlength(t["tag"], font=tf) <= maxw or px <= 22: break
        px -= 1
    d.text((X, 462 * S), t["tag"], font=tf, fill=MUTED)

    # alan adı (alt güvenli alan: taban çizgisi y <= 570)
    d.text((X, 556 * S), "kontratbank.com", font=f(FONT_B, 26), fill=FAINT, anchor="ls")

    out_img = img.convert("RGB").resize((W, H), Image.LANCZOS)
    out_img.save(out, optimize=True)
    # çok büyükse 256 renge indir
    import os
    size = os.path.getsize(out)
    if size > 280_000:
        out_img.quantize(256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(out, optimize=True)
        size = os.path.getsize(out)
    print(lang, out, size, "B", px, "px tagline")

make("tr", sys.argv[1])
make("en", sys.argv[2])
