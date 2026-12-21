/** 协和语机械翻译器（源：D:\\work_zone\\协和语机械翻译器.html 的汉文→协和语规则；纯文本离线转换，不调用网络/大模型）。 */
export interface TaisaTranslatorHit { kind: string; from: string; to: string }
export interface TaisaTranslatorResult { out: string; hits: TaisaTranslatorHit[] }
const LEXICON: ReadonlyArray<{ zh: string; ky: string }> = [
  {
    "zh": "客满",
    "ky": "满员"
  },
  {
    "zh": "标题",
    "ky": "表题"
  },
  {
    "zh": "愿望",
    "ky": "志望"
  },
  {
    "zh": "下述",
    "ky": "下记"
  },
  {
    "zh": "局部",
    "ky": "局所"
  },
  {
    "zh": "数日",
    "ky": "数日间"
  },
  {
    "zh": "分钟",
    "ky": "分间"
  },
  {
    "zh": "交公粮",
    "ky": "出荷"
  },
  {
    "zh": "广播",
    "ky": "放送"
  },
  {
    "zh": "广播电台",
    "ky": "放送局"
  },
  {
    "zh": "邮政",
    "ky": "邮便"
  },
  {
    "zh": "提价",
    "ky": "提涨"
  },
  {
    "zh": "振奋",
    "ky": "振刷"
  },
  {
    "zh": "镇压",
    "ky": "镇和"
  },
  {
    "zh": "纷纷参加",
    "ky": "纷投"
  },
  {
    "zh": "标准",
    "ky": "水准"
  },
  {
    "zh": "性质",
    "ky": "本质"
  },
  {
    "zh": "工钱",
    "ky": "劳金"
  },
  {
    "zh": "挣钱",
    "ky": "吃劳金"
  },
  {
    "zh": "电影",
    "ky": "映画"
  },
  {
    "zh": "电影院",
    "ky": "映画馆"
  },
  {
    "zh": "照片",
    "ky": "写真"
  },
  {
    "zh": "护士",
    "ky": "看护妇"
  },
  {
    "zh": "手续费",
    "ky": "手续料"
  },
  {
    "zh": "饭馆",
    "ky": "料理屋"
  },
  {
    "zh": "菜",
    "ky": "料理"
  },
  {
    "zh": "自来水笔",
    "ky": "万年笔"
  },
  {
    "zh": "郊游",
    "ky": "远足"
  },
  {
    "zh": "职工",
    "ky": "从业员"
  },
  {
    "zh": "分配",
    "ky": "割当"
  },
  {
    "zh": "厕所",
    "ky": "便所"
  },
  {
    "zh": "费用",
    "ky": "料金"
  },
  {
    "zh": "上班",
    "ky": "通勤"
  },
  {
    "zh": "劳动服务",
    "ky": "勤劳奉仕"
  },
  {
    "zh": "工人",
    "ky": "苦力"
  },
  {
    "zh": "劳动力",
    "ky": "劳力"
  },
  {
    "zh": "出差",
    "ky": "出张"
  },
  {
    "zh": "向导",
    "ky": "案内"
  },
  {
    "zh": "主办",
    "ky": "主催"
  },
  {
    "zh": "门牌号",
    "ky": "番地"
  },
  {
    "zh": "很",
    "ky": "大大的"
  },
  {
    "zh": "非常",
    "ky": "大大的"
  },
  {
    "zh": "一点",
    "ky": "少少"
  },
  {
    "zh": "快点",
    "ky": "快快的"
  },
  {
    "zh": "吃饭",
    "ky": "咪西咪西"
  },
  {
    "zh": "工作",
    "ky": "干活"
  },
  {
    "zh": "做什么",
    "ky": "什么的干活"
  },
  {
    "zh": "干什么",
    "ky": "什么的干活"
  },
  {
    "zh": "死",
    "ky": "死啦死啦的"
  },
  {
    "zh": "钱",
    "ky": "金票"
  },
  {
    "zh": "名片",
    "ky": "名刺"
  },
  {
    "zh": "车票",
    "ky": "切符"
  },
  {
    "zh": "医院",
    "ky": "病院"
  },
  {
    "zh": "医生",
    "ky": "医者"
  },
  {
    "zh": "老师",
    "ky": "先生"
  },
  {
    "zh": "汽车",
    "ky": "自动车"
  },
  {
    "zh": "自行车",
    "ky": "自转车"
  },
  {
    "zh": "全部",
    "ky": "全般"
  },
  {
    "zh": "简单",
    "ky": "简易"
  },
  {
    "zh": "漂亮",
    "ky": "奇丽"
  }
];
const PHRASES: ReadonlyArray<{ zh: string; ky: string }> = [
  {
    "zh": "你做什么？",
    "ky": "你的，什么的干活？"
  },
  {
    "zh": "你干什么？",
    "ky": "你的，什么的干活？"
  },
  {
    "zh": "你做什么工作？",
    "ky": "你的，什么的干活？"
  },
  {
    "zh": "我吃饭",
    "ky": "我的，咪西咪西，干活计"
  },
  {
    "zh": "你把这个给我",
    "ky": "你的，这个，我的，进上"
  },
  {
    "zh": "你快点工作",
    "ky": "你的，快快的，干活的好"
  },
  {
    "zh": "我很好",
    "ky": "我的，大大的好"
  },
  {
    "zh": "这个多少钱？",
    "ky": "这个的，いくらか？"
  },
  {
    "zh": "你这个东西卖多少钱？",
    "ky": "你的，这个的，いくらか？"
  },
  {
    "zh": "慢慢来",
    "ky": "マンマンデー"
  },
  {
    "zh": "你慢慢走",
    "ky": "你的，慢慢的，走"
  },
  {
    "zh": "你叫什么名字？",
    "ky": "你的，名字的，什么？"
  },
  {
    "zh": "谢谢",
    "ky": "ありがとう"
  },
  {
    "zh": "再见",
    "ky": "さようなら"
  },
  {
    "zh": "明白",
    "ky": "わかった"
  }
];
function escReg(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function normKey(s: unknown): string {
  return String(s).replace(/[\s，,。.！!？?、；;：:·「」『』“”‘’"'（）()—\-\u3000]/g, '').toLowerCase();
}
function getPairs(): Array<{ from: string; to: string }> {
  const arr: Array<{ from: string; to: string }> = [];
  for (const e of LEXICON) {
    if (!e.zh || !e.ky || e.zh === e.ky) continue;
    arr.push({ from: e.zh, to: e.ky });
  }
  arr.sort((a, b) => b.from.length - a.from.length);
  const seen = new Set<string>();
  return arr.filter((p) => { if (seen.has(p.from)) return false; seen.add(p.from); return true; });
}
function applyDict(text: string): { out: string; hits: TaisaTranslatorHit[] } {
  const pairs = getPairs();
  if (!pairs.length) return { out: text, hits: [] };
  const map = new Map<string, string>();
  for (const p of pairs) map.set(p.from, p.to);
  const re = new RegExp(pairs.map((p) => escReg(p.from)).join('|'), 'g');
  const hits: TaisaTranslatorHit[] = [];
  const out = text.replace(re, (m) => {
    const to = map.get(m) || m;
    hits.push({ kind: '词表', from: m, to });
    return to;
  });
  return { out, hits };
}
function grammarZh(text: string): { out: string; hits: TaisaTranslatorHit[] } {
  let out = text;
  const hits: TaisaTranslatorHit[] = [];
  out = out.replace(/(我们|你们|他们|她们|咱们|我|你|他|她|您)(?!的)/g, (m) => {
    hits.push({ kind: '规程', from: m, to: m + '的' });
    return m + '的';
  });
  out = out.replace(/((?:我们|你们|他们|她们|咱们|我|你|他|她|您)的)(?=[^\s，,。.！!？?；;：:])/g, (m) => {
    hits.push({ kind: '规程', from: m, to: m + '，' });
    return m + '，';
  });
  out = out.replace(/\s*[吗呢]\s*[？?]?\s*$/, () => {
    hits.push({ kind: '规程', from: '吗／呢', to: '？' });
    return '？';
  });
  return { out, hits };
}
export function taisaTranslatorTransform(input: unknown): string {
  const raw = String(input == null ? '' : input).trim();
  if (!raw) return '';
  const k = normKey(raw);
  for (const p of PHRASES) if (normKey(p.zh) === k) return p.ky;
  let out = raw;
  const d = applyDict(out);
  out = d.out;
  const g = grammarZh(out);
  return g.out;
}
