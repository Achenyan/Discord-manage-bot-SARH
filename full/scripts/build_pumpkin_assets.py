"""把南瓜作物八形态与南瓜壳四件素材并入 FS 农场静态资产目录（可重复执行）。

用法：python scripts/build_pumpkin_assets.py <pumpkin_crop目录> <pumpkin_shell_props目录>
普通五阶段追加 plants_spritesheet 第7行；巨大化/金巨大化追加第7列；并复制单图、图标和变异三态。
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
    if len(sys.argv) < 3:
        raise SystemExit("需要传入 pumpkin_crop 与 pumpkin_shell_props 素材目录")
    crop = Path(sys.argv[1])
    shell = Path(sys.argv[2])
    farm = ASSETS / "farm"
    icons = ASSETS / "icons"
    gmax = ASSETS / "gigantamax"
    mutations = ASSETS / "mutations"

    stages = ["01_seed", "02_seedling", "03_growing", "04_flowering", "05_fruiting"]
    row = 6
    plants_new = [(col * 128, row * 128, crop / "png" / "128" / f"pumpkin_{stage}.png") for col, stage in enumerate(stages)]
    append_region(farm / "plants_spritesheet.png", farm / "plants_spritesheet.png", (640, 768), (640, 896), plants_new)

    append_region(farm / "giants_spritesheet.png", farm / "giants_spritesheet.png", (1536, 256), (1792, 256),
                  [(row * 256, 0, crop / "png" / "256" / "giant_pumpkin.png")])
    append_region(farm / "golden_giants_spritesheet.png", farm / "golden_giants_spritesheet.png", (1536, 256), (1792, 256),
                  [(row * 256, 0, crop / "png" / "256" / "golden_giant_pumpkin.png")])

    shutil.copyfile(crop / "png" / "128" / "pumpkin_01_seed.png", icons / "pumpkin_01_seed.png")
    shutil.copyfile(shell / "png" / "pumpkin_fruit.png", icons / "pumpkin_fruit.png")
    shutil.copyfile(crop / "png" / "256" / "giant_pumpkin.png", farm / "giant_pumpkin.png")
    shutil.copyfile(crop / "png" / "256" / "golden_giant_pumpkin.png", farm / "golden_giant_pumpkin.png")
    shutil.copyfile(crop / "png" / "256" / "gigantamax_pumpkin.png", gmax / "gigantamax_pumpkin.png")

    for name in ("pumpkin_shell_fruiting.png", "pumpkin_shell_giant.png", "pumpkin_shell_fruit.png"):
        shutil.copyfile(shell / "png" / name, mutations / name)
    print("南瓜第七行/列雪碧图、普通/金/极巨图、果实种子图标、南瓜壳变异三态素材已并入")


if __name__ == "__main__":
    main()
