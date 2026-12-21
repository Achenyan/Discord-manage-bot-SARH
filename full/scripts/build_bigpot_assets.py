"""把「大锅与食物」素材并入 FS 农场静态资产目录（可重复执行）。

用法：python scripts/build_bigpot_assets.py <大锅与食物目录>
"""
from __future__ import annotations

import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "static" / "FSfarm" / "assets" / "bigpot"

MAPPING = {
    "大锅_空锅.png": "big_pot_empty.png",
    "大锅_工作中.png": "big_pot_working.png",
    "稻叶白饭团.png": "rice_ball.png",
    "亨氏番茄酱.png": "heinz_ketchup.png",
    "青花瓷盘炒白菜.png": "stir_fried_cabbage.png",
    "口嚼酒头像版.png": "jiuxian_koujiao_sake.png",
    "日式清酒.png": "japanese_sake.png",
    "升天·清酒.png": "ascended_sake.png",
}


def main() -> None:
    if len(sys.argv) < 2:
        raise SystemExit("需要传入「大锅与食物」素材目录")
    src = Path(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    for raw, target in MAPPING.items():
        p = src / raw
        if not p.exists():
            raise SystemExit(f"缺少素材：{p}")
        shutil.copyfile(p, OUT / target)
    print("大锅两态图 + 6 张食物图已复制到 static/FSfarm/assets/bigpot/")


if __name__ == "__main__":
    main()
