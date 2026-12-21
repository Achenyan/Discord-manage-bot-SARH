"""把旱稻作物素材并入 FS 农场静态资产目录（可重复执行）。

用法：python scripts/build_upland_rice_assets.py <upland_rice目录>
普通五阶段追加 plants_spritesheet 第8行（row7）；巨大化/金巨大化追加第8列；
并复制 256px 巨大化/金巨大化/极巨化单图与种子/果束图标。
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "static" / "FSfarm" / "assets"


def append_region(src: Path, dst: Path, keep_size: tuple[int, int], new_size: tuple[int, int], blits: list[tuple[int, int, Path]]) -> None:
    cur = Image.open(src).convert("RGBA")
    keep_w, keep_h = keep_size
    kept = cur.crop((0, 0, min(keep_w, cur.width), min(keep_h, cur.height)))
    canvas = Image.new("RGBA", new_size, (0, 0, 0, 0))
    canvas.paste(kept, (0, 0))
    for x, y, p in blits:
        img = Image.open(p).convert("RGBA")
        if img.size not in ((128, 128), (256, 256)):
            raise SystemExit(f"Unexpected asset size {img.size}: {p}")
        canvas.paste(img, (x, y))
    canvas.save(dst, "PNG", optimize=True)


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("需要传入 upland_rice 素材目录")
    src = Path(sys.argv[1])
    png = src / "PNG"
    farm = ASSETS / "farm"
    icons = ASSETS / "icons"
    gmax = ASSETS / "gigantamax"

    stages = ["01_seed", "02_seedling", "03_growing", "04_flowering", "05_fruiting"]
    row = 7
    plants_new = [(col * 128, row * 128, png / f"upland_rice_{stage}.png") for col, stage in enumerate(stages)]
    append_region(farm / "plants_spritesheet.png", farm / "plants_spritesheet.png", (640, 896), (640, 1024), plants_new)

    append_region(farm / "giants_spritesheet.png", farm / "giants_spritesheet.png", (1792, 256), (2048, 256),
                  [(row * 256, 0, png / "giant_upland_rice.png")])
    append_region(farm / "golden_giants_spritesheet.png", farm / "golden_giants_spritesheet.png", (1792, 256), (2048, 256),
                  [(row * 256, 0, png / "golden_giant_upland_rice.png")])

    shutil.copyfile(png / "upland_rice_01_seed.png", icons / "upland_rice_01_seed.png")
    shutil.copyfile(png / "upland_rice_harvest.png", icons / "upland_rice_harvest.png")
    shutil.copyfile(png / "giant_upland_rice.png", farm / "giant_upland_rice.png")
    shutil.copyfile(png / "golden_giant_upland_rice.png", farm / "golden_giant_upland_rice.png")
    shutil.copyfile(png / "gigantamax_upland_rice.png", gmax / "gigantamax_upland_rice.png")
    print("旱稻第八行/列雪碧图、普通/金/极巨图、种子/果束图标素材已并入")


if __name__ == "__main__":
    main()
