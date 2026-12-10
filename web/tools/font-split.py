# 웹 글꼴을 글자 영역별로 나눈다(첫 화면이 쓰는 영역만 받게, @font-face unicode-range).
#   uv run --no-project --with fonttools==4.55.3 --with brotli python -I web/tools/font-split.py
# 원본 web/src/fonts/<이름>.woff2 → web/src/fonts/split/<이름>.<영역>.woff2, web/src/css/web.css 맨 앞 @font-face 묶음을 다시 씀.
# 영역 = base(라틴 · 기호 · 그 밖) · hangul · kana · cjk. 글리프 · 힌팅 · 표는 원본 그대로 두고 cmap 만 영역의 글자로 줄인다.
# 원본은 저장소에만 둔다(web/build.mjs 가 dist 에 넣지 않음, splash-text.mjs 가 씀). Vercel 빌드에는 파이썬이 없어 나눈 결과를 저장소에 둔다.
# 같은 @font-face 순서(Galmuri14 · Galmuri11 · Galmuri11-Bold)를 지킨다: 같은 family · weight 는 뒤에 정의한 것이 먼저 쓰이고,
# 그 글꼴에 없는 글자만 앞의 것으로 내려간다(지금 Galmuri11 = Bold 우선 · 한자는 Regular).
import os
import re
import sys
from fontTools import subset
from fontTools.ttLib import TTFont

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fonts = os.path.join(root, "src", "fonts")
out_dir = os.path.join(fonts, "split")
css_file = os.path.join(root, "src", "css", "web.css")

FACES = [("Galmuri14", "Galmuri14"), ("Galmuri11", "Galmuri11"), ("Galmuri11", "Galmuri11-Bold")]
AREAS = {
    "hangul": [(0x1100, 0x11FF), (0x3130, 0x318F), (0xA960, 0xA97F), (0xAC00, 0xD7FF)],
    "kana": [(0x3000, 0x303F), (0x3040, 0x30FF), (0x31F0, 0x31FF)],
    "cjk": [(0x3400, 0x4DBF), (0x4E00, 0x9FFF), (0xF900, 0xFAFF)],
}
ORDER = ["base", "hangul", "kana", "cjk"]


def area_of(cp):
    for name, ranges in AREAS.items():
        if any(a <= cp <= b for a, b in ranges):
            return name
    return "base"


def ranges_text(cps):
    cps = sorted(cps)
    parts = []
    start = prev = cps[0]
    for cp in cps[1:]:
        if cp == prev + 1:
            prev = cp
            continue
        parts.append((start, prev))
        start = prev = cp
    parts.append((start, prev))
    return ", ".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in parts)


def cut(src, cps, dst):
    opts = subset.Options()
    opts.flavor = "woff2"
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.name_languages = ["*"]
    opts.notdef_outline = True
    opts.legacy_kern = True
    opts.drop_tables = []
    opts.hinting = True
    opts.glyph_names = False
    sub = subset.Subsetter(options=opts)
    sub.populate(unicodes=sorted(cps))
    font = TTFont(src)
    sub.subset(font)
    font.flavor = "woff2"
    font.save(dst)


os.makedirs(out_dir, exist_ok=True)
for name in os.listdir(out_dir):
    if name.endswith(".woff2"):
        os.remove(os.path.join(out_dir, name))
rules = []
total = 0
for family, file in FACES:
    src = os.path.join(fonts, f"{file}.woff2")
    cmap = TTFont(src).getBestCmap()
    groups = {}
    for cp in cmap:
        groups.setdefault(area_of(cp), set()).add(cp)
    for area in ORDER:
        cps = groups.get(area)
        if not cps:
            continue
        dst = os.path.join(out_dir, f"{file}.{area}.woff2")
        cut(src, cps, dst)
        size = os.path.getsize(dst)
        total += size
        print(f"{file}.{area}.woff2 {len(cps)}자 {size}B")
        rules.append(
            "@font-face {\n"
            f'  font-family: "{family}";\n'
            "  font-style: normal;\n"
            "  font-weight: 400;\n"
            "  font-display: block;\n"
            f'  src: url("/fonts/split/{file}.{area}.woff2") format("woff2");\n'
            f"  unicode-range: {ranges_text(cps)};\n"
            "}\n"
        )

css = open(css_file, encoding="utf-8").read()
at = css.index(":root {")
if not re.fullmatch(r"(?:\s*@font-face\s*\{[^}]*\}\s*)+", css[:at]):
    sys.exit("web.css 맨 앞이 @font-face 묶음이 아닙니다")
with open(css_file, "w", encoding="utf-8", newline="\n") as f:
    f.write("\n".join(rules) + "\n" + css[at:])
print(f"나눈 글꼴 {len(rules)}개 {total}B · web.css @font-face 다시 씀")
