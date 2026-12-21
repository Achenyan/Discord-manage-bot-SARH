"""把葡萄/柠檬素材并入 FS 农场网页雪碧图与静态目录。

用法：python scripts/build_grape_lemon_assets.py <grape_lemon_crops目录>
脚本可重复执行：每次从现有雪碧图保留前 4 个旧作物，再重新追加葡萄、柠檬的第 4、5 行/列。
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

from PIL import Image


ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "static" / "FSfarm" / "assets"


def paste_sheet(src: Path, dst: Path, old_size: tuple[int, int], new_size: tuple[int, int], new_dirs: list[tuple[int, int, Path]]) -> None:
    old = Image.open(src).convert("RGBA")
    # 已执行过脚本时保留旧四作物的固定区域，重新覆盖新增部分，保证幂等。
    keep_w, keep_h = old_size
    old = old.crop((0, 0, min(keep_w, old.width), min(keep_h, old.height)))
    canvas = Image.new("RGBA", new_size, (0, 0, 0, 0))
    canvas.paste(old, (0, 0))
    for x, y, path in new_dirs:
        img = Image.open(path).convert("RGBA")
        canvas.paste(img, (x, y))
    canvas.save(dst, "PNG")


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("需要传入 grape_lemon_crops 素材目录")
    src = Path(sys.argv[1])
    farm = ASSETS / "farm"
    icons = ASSETS / "icons"
    gmax = ASSETS / "gigantamax"

    stages = ["01_seed", "02_seedling", "03_growing", "04_flowering", "05_fruiting"]
    plant_new: list[tuple[int, int, Path]] = []
    for row_offset, crop in enumerate(("grape", "lemon")):
        for col, stage in enumerate(stages):
            plant_new.append((col * 128, (4 + row_offset) * 128, src / "png" / "128" / f"{crop}_{stage}.png"))
    paste_sheet(farm / "plants_spritesheet.png", farm / "plants_spritesheet.png", (640, 512), (640, 768), plant_new)

    giant_new = [
        (4 * 256, 0, src / "png" / "256" / "giant_grape.png"),
        (5 * 256, 0, src / "png" / "256" / "giant_lemon.png"),
    ]
    paste_sheet(farm / "giants_spritesheet.png", farm / "giants_spritesheet.png", (1024, 256), (1536, 256), giant_new)

    golden_new = [
        (4 * 256, 0, src / "png" / "256" / "golden_giant_grape.png"),
        (5 * 256, 0, src / "png" / "256" / "golden_giant_lemon.png"),
    ]
    paste_sheet(farm / "golden_giants_spritesheet.png", farm / "golden_giants_spritesheet.png", (1024, 256), (1536, 256), golden_new)

    # 同时保留单张巨大化/金巨大化图，供金/极巨化展品在缺少 320×400 雕像衍生图时回退使用。
    for name in ("giant_grape.png", "giant_lemon.png", "golden_giant_grape.png", "golden_giant_lemon.png"):
        shutil.copyfile(src / "png" / "256" / name, farm / name)
    for name in ("gigantamax_grape.png", "gigantamax_lemon.png"):
        shutil.copyfile(src / "png" / "256" / name, gmax / name)

    # 网页图标：种子用 01_seed；果实/亩产图标用结果期 05_fruiting。
    for crop in ("grape", "lemon"):
        shutil.copyfile(src / "png" / "128" / f"{crop}_01_seed.png", icons / f"{crop}_01_seed.png")
        shutil.copyfile(src / "png" / "128" / f"{crop}_05_fruiting.png", icons / f"{crop}_fruiting.png")

    print("葡萄/柠檬雪碧图与静态图片已合并完成")


if __name__ == "__main__":
    main()
