/**
 * Claude翻译器：对被施法者发出的消息做正则检测——
 * 含有简体中文 / 繁体中文 / 中文标点（三项可在后台分别开关）或命中后台配置的自定义关键词正则时，
 * 该消息会被替换为封号文案。检测纯正则，不调用大模型。
 */

export const CLAUDE_SUSPEND_TEXT = 'Your account has been suspended';

export interface ClaudeFilterConfig {
  /** 简体中文检测开关 */
  simp: boolean;
  /** 繁体中文检测开关 */
  trad: boolean;
  /** 中文标点检测开关 */
  punct: boolean;
  /** 自定义关键词正则：一行一条（留空 = 不启用），保存时会校验能否编译 */
  regex: string;
}

export const DEFAULT_CLAUDE_FILTER: ClaudeFilterConfig = { simp: true, trad: true, punct: true, regex: '' };

export async function getClaudeFilterConfig(db: D1Database): Promise<ClaudeFilterConfig> {
  try {
    const row = await db
      .prepare('SELECT simp, trad, punct, regex FROM claude_filter_config WHERE id = 1')
      .first<{ simp: number; trad: number; punct: number; regex: string }>();
    return {
      simp: row ? Number(row.simp) === 1 : true,
      trad: row ? Number(row.trad) === 1 : true,
      punct: row ? Number(row.punct) === 1 : true,
      regex: String(row?.regex ?? ''),
    };
  } catch (e) {
    console.error('[claude-filter] get config error', e);
    return { ...DEFAULT_CLAUDE_FILTER };
  }
}

export async function saveClaudeFilterConfig(
  db: D1Database,
  patch: { simp?: boolean; trad?: boolean; punct?: boolean; regex?: string }
): Promise<void> {
  const cur = await getClaudeFilterConfig(db);
  const simp = patch.simp === undefined ? (cur.simp ? 1 : 0) : patch.simp ? 1 : 0;
  const trad = patch.trad === undefined ? (cur.trad ? 1 : 0) : patch.trad ? 1 : 0;
  const punct = patch.punct === undefined ? (cur.punct ? 1 : 0) : patch.punct ? 1 : 0;
  const regex = patch.regex === undefined ? cur.regex : patch.regex;
  await db
    .prepare(
      "INSERT INTO claude_filter_config (id, simp, trad, punct, regex, updated_at) VALUES (1, ?, ?, ?, ?, datetime('now')) " +
        'ON CONFLICT(id) DO UPDATE SET simp = excluded.simp, trad = excluded.trad, punct = excluded.punct, regex = excluded.regex, updated_at = datetime(\'now\')'
    )
    .bind(simp, trad, punct, regex)
    .run();
}

/** 常用「简→繁」单字对照（每个词两个字符：前=简体专用写法，后=繁体写法） */
const HAN_PAIRS = `爱愛 碍礙 袄襖 罢罷 摆擺 败敗 办辦 绑綁 帮幫 宝寶 饱飽 报報 备備 贝貝 笔筆 币幣 毕畢 闭閉 边邊 编編 变變 辩辯 标標 表錶 别別 宾賓 饼餅 并並 补補 财財 参參 蚕蠶 惭慚 残殘 灿燦 苍蒼 仓倉 沧滄 厕廁 侧側 册冊 测測 层層 偿償 厂廠 长長 尝嘗 车車 彻徹 尘塵 陈陳 衬襯 称稱 惩懲 迟遲 冲衝 虫蟲 宠寵 筹籌 绸綢 丑醜 厨廚 础礎 处處 触觸 传傳 疮瘡 闯闖 创創 纯純 词詞 辞辭 聪聰 丛叢 凑湊 窜竄 错錯 达達 带帶 贷貸 担擔 单單 胆膽 弹彈 当當 挡擋 党黨 荡蕩 导導 岛島 灯燈 邓鄧 敌敵 递遞 点點 电電 垫墊 钓釣 调調 谍諜 叠疊 顶頂 订訂 东東 动動 冻凍 栋棟 斗鬥 独獨 读讀 赌賭 镀鍍 锻鍛 断斷 缎緞 队隊 对對 吨噸 顿頓 夺奪 堕墮 鹅鵝 额額 恶惡 饿餓 儿兒 尔爾 饵餌 贰貳 发發 罚罰 阀閥 烦煩 范範 贩販 饭飯 访訪 纺紡 飞飛 废廢 费費 纷紛 坟墳 奋奮 愤憤 粪糞 丰豐 风風 枫楓 疯瘋 锋鋒 缝縫 讽諷 凤鳳 肤膚 妇婦 复復 该該 钙鈣 盖蓋 干乾 赶趕 岗崗 刚剛 纲綱 钢鋼 阁閣 鸽鴿 搁擱 个個 给給 巩鞏 沟溝 构構 购購 够夠 顾顧 剐剮 挂掛 关關 观觀 馆館 惯慣 贯貫 广廣 归歸 龟龜 规規 柜櫃 国國 过過 汉漢 骇駭 韩韓 号號 鹤鶴 贺賀 轰轟 鸿鴻 红紅 护護 沪滬 户戶 华華 画畫 划劃 话話 怀懷 坏壞 欢歡 环環 还還 缓緩 换換 唤喚 痪瘓 谎謊 挥揮 辉輝 毁毀 贿賄 秽穢 会會 汇匯 讳諱 诲誨 绘繪 荤葷 浑渾 伙夥 获獲 货貨 祸禍 击擊 鸡雞 积積 极極 级級 挤擠 几幾 剂劑 济濟 计計 记記 际際 继繼 纪紀 夹夾 荚莢 颊頰 贾賈 钾鉀 价價 驾駕 歼殲 艰艱 坚堅 笺箋 间間 简簡 俭儉 捡撿 检檢 减減 荐薦 鉴鑒 践踐 贱賤 见見 键鍵 舰艦 剑劍 饯餞 渐漸 溅濺 涧澗 将將 浆漿 桨槳 奖獎 讲講 酱醬 胶膠 浇澆 骄驕 娇嬌 搅攪 铰鉸 矫矯 觉覺 较較 轿轎 阶階 节節 杰傑 结結 洁潔 届屆 紧緊 谨謹 进進 晋晉 尽盡 劲勁 荆荊 茎莖 经經 静靜 惊驚 竞競 净淨 旧舊 纠糾 驹駒 举舉 据據 锯鋸 惧懼 剧劇 鹃鵑 绢絹 决決 绝絕 军軍 骏駿 开開 凯凱 壳殼 课課 垦墾 恳懇 抠摳 库庫 裤褲 夸誇 块塊 亏虧 扩擴 阔闊 蜡蠟 腊臘 来來 莱萊 赖賴 蓝藍 拦攔 栏欄 篮籃 兰蘭 揽攬 览覽 懒懶 缆纜 烂爛 滥濫 捞撈 劳勞 涝澇 乐樂 垒壘 类類 泪淚 篱籬 离離 礼禮 丽麗 励勵 历歷 厉厲 隶隸 帘簾 联聯 怜憐 莲蓮 连連 链鏈 练練 炼煉 粮糧 两兩 辆輛 谅諒 疗療 辽遼 猎獵 临臨 邻鄰 岭嶺 龄齡 铃鈴 灵靈 领領 刘劉 龙龍 聋聾 笼籠 陇隴 楼樓 卢盧 芦蘆 炉爐 陆陸 录錄 滤濾 绿綠 乱亂 仑侖 轮輪 论論 锣鑼 罗羅 萝蘿 逻邏 络絡 妈媽 马馬 码碼 玛瑪 骂罵 买買 迈邁 麦麥 卖賣 脉脈 蛮蠻 馒饅 满滿 猫貓 贸貿 么麼 没沒 镁鎂 门門 闷悶 们們 梦夢 弥彌 谜謎 觅覓 绵綿 缅緬 庙廟 灭滅 悯憫 闽閩 鸣鳴 铭銘 谬謬 亩畝 谋謀 难難 恼惱 脑腦 闹鬧 内內 拟擬 酿釀 鸟鳥 聂聶 宁寧 拧擰 农農 浓濃 脓膿 疟瘧 欧歐 鸥鷗 呕嘔 盘盤 庞龐 赔賠 喷噴 鹏鵬 骗騙 飘飄 频頻 贫貧 凭憑 苹蘋 评評 扑撲 铺鋪 朴樸 谱譜 齐齊 骑騎 岂豈 启啟 迁遷 签簽 谦謙 钱錢 钳鉗 浅淺 谴譴 枪槍 墙牆 强強 抢搶 桥橋 侨僑 翘翹 窍竅 窃竊 亲親 轻輕 氢氫 倾傾 顷頃 请請 庆慶 琼瓊 穷窮 趋趨 区區 驱驅 权權 劝勸 却卻 让讓 扰擾 热熱 认認 韧韌 荣榮 绒絨 软軟 锐銳 洒灑 萨薩 赛賽 伞傘 丧喪 扫掃 涩澀 杀殺 纱紗 筛篩 晒曬 伤傷 赏賞 烧燒 绍紹 摄攝 设設 绅紳 审審 婶嬸 肾腎 渗滲 声聲 绳繩 胜勝 圣聖 师師 狮獅 湿濕 诗詩 时時 蚀蝕 实實 识識 势勢 适適 释釋 饰飾 视視 试試 寿壽 兽獸 枢樞 输輸 书書 术術 树樹 帅帥 双雙 谁誰 税稅 顺順 说說 硕碩 烁爍 丝絲 饲飼 颂頌 讼訟 诵誦 苏蘇 诉訴 肃肅 虽雖 岁歲 孙孫 损損 缩縮 琐瑣 锁鎖 獭獺 挞撻 台臺 态態 摊攤 贪貪 瘫癱 滩灘 谭譚 谈談 叹嘆 汤湯 烫燙 涛濤 讨討 腾騰 誊謄 题題 体體 条條 铁鐵 厅廳 头頭 图圖 团團 颓頹 蜕蛻 脱脫 驼駝 椭橢 洼窪 袜襪 弯彎 湾灣 顽頑 万萬 网網 韦韋 违違 围圍 为為 维維 伟偉 伪偽 纬緯 谓謂 卫衛 温溫 闻聞 纹紋 稳穩 问問 瓮甕 蜗蝸 涡渦 窝窩 卧臥 呜嗚 钨鎢 乌烏 污汙 诬誣 无無 芜蕪 吴吳 坞塢 雾霧 务務 误誤 锡錫 牺犧 袭襲 习習 戏戲 细細 辖轄 峡峽 侠俠 狭狹 吓嚇 鲜鮮 纤纖 咸鹹 贤賢 衔銜 显顯 险險 现現 献獻 县縣 馅餡 羡羨 宪憲 线線 厢廂 镶鑲 乡鄉 详詳 响響 项項 萧蕭 销銷 晓曉 啸嘯 蝎蠍 协協 挟挾 携攜 胁脅 谐諧 写寫 泻瀉 谢謝 锌鋅 兴興 汹洶 锈鏽 绣繡 虚虛 嘘噓 须須 许許 绪緒 续續 轩軒 悬懸 选選 癣癬 绚絢 学學 勋勳 询詢 寻尋 驯馴 训訓 讯訊 逊遜 压壓 鸦鴉 鸭鴨 哑啞 亚亞 讶訝 烟煙 盐鹽 严嚴 颜顏 阎閻 艳艷 厌厭 砚硯 谚諺 验驗 鸯鴦 杨楊 扬揚 疡瘍 阳陽 痒癢 养養 样樣 谣謠 摇搖 尧堯 遥遙 药藥 爷爺 页頁 业業 叶葉 医醫 颐頤 遗遺 仪儀 蚁蟻 艺藝 亿億 忆憶 义義 议議 诣詣 译譯 异異 绎繹 荫蔭 阴陰 银銀 饮飲 隐隱 樱櫻 婴嬰 鹰鷹 应應 缨纓 莹瑩 萤螢 营營 荧熒 蝇蠅 赢贏 颖穎 哟喲 拥擁 佣傭 踊踴 咏詠 涌湧 优優 忧憂 邮郵 铀鈾 犹猶 游遊 诱誘 于於 舆輿 鱼魚 渔漁 与與 屿嶼 语語 吁籲 郁鬱 誉譽 预預 驭馭 鸳鴛 渊淵 辕轅 园園 圆圓 员員 缘緣 远遠 愿願 约約 跃躍 钥鑰 岳嶽 粤粵 悦悅 阅閱 云雲 陨隕 运運 蕴蘊 韵韻 杂雜 灾災 载載 攒攢 暂暫 赞贊 赃贓 脏髒 枣棗 责責 择擇 则則 泽澤 贼賊 赠贈 扎紮 轧軋 铡鍘 闸閘 诈詐 斋齋 债債 毡氈 盏盞 斩斬 辗輾 崭嶄 栈棧 战戰 绽綻 张張 涨漲 帐帳 账賬 胀脹 赵趙 蛰蟄 辙轍 这這 贞貞 针針 侦偵 诊診 镇鎮 阵陣 挣掙 睁睜 争爭 狰猙 帧幀 郑鄭 证證 织織 职職 执執 纸紙 挚摯 掷擲 帜幟 质質 滞滯 钟鐘 终終 种種 肿腫 众眾 皱皺 昼晝 骤驟 猪豬 诸諸 诛誅 烛燭 嘱囑 贮貯 铸鑄 筑築 驻駐 专專 砖磚 转轉 赚賺 桩樁 庄莊 装裝 妆妝 壮壯 状狀 锥錐 坠墜 缀綴 谆諄 准準 浊濁 兹茲 资資 渍漬 综綜 总總 纵縱 邹鄒 诅詛 组組 钻鑽`;

const TRAD_ONLY = new Set<string>();
const SIMP_ONLY = new Set<string>();
for (const pair of HAN_PAIRS.split(/\s+/)) {
  if (Array.from(pair).length !== 2) continue;
  const [s, t] = Array.from(pair);
  if (s !== t) SIMP_ONLY.add(s);
  if (s !== t) TRAD_ONLY.add(t);
}
// 两边都出现过的字不能算“专用”，去掉
for (const c of Array.from(SIMP_ONLY)) if (TRAD_ONLY.has(c)) SIMP_ONLY.delete(c);
for (const c of Array.from(TRAD_ONLY)) if (SIMP_ONLY.has(c)) TRAD_ONLY.delete(c);

function escClass(chars: Iterable<string>): string {
  let out = '';
  for (const c of chars) out += c.replace(/[\\\]^-]/g, '\\$&');
  return out;
}

const HAN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const SIMP_RE = new RegExp(`[${escClass(SIMP_ONLY)}]`);
const TRAD_RE = new RegExp(`[${escClass(TRAD_ONLY)}]`);

/** 中文标点（含常见全角标点与中文引号） */
const ZH_PUNCT_RE = /[，。！？；：、（）【】《》〈〉「」『』〔〕…—～·“”‘’＂＇]/;

/** 校验自定义正则：返回不合法的那一条（错误信息），全部合法返回 null */
export function validateCustomRegexes(regex: string): string | null {
  const lines = String(regex ?? '').split(/\r?\n/);
  if (lines.length > 200) return '自定义正则最多 200 行';
  for (let i = 0; i < lines.length; i++) {
    const p = lines[i].trim();
    if (!p) continue;
    if (p.length > 500) return `第 ${i + 1} 行正则过长（最多 500 字符）`;
    try {
      new RegExp(p, 'iu');
    } catch (e) {
      return `第 ${i + 1} 行正则不合法：${(e as Error).message}`;
    }
  }
  return null;
}

/**
 * 检测原文是否命中 Claude翻译器 的规则。
 * 命中返回规则名（simp / trad / punct / custom:<行号>），未命中返回 null。
 *  - 繁体：含任一繁体专用字
 *  - 简体：含任一简体专用字；或只含共用汉字且不含繁体专用字的文本（如「你好」）按简体算
 */
export function matchClaudeFilter(text: string, cfg: ClaudeFilterConfig): string | null {
  const t = String(text ?? '');
  if (!t) return null;
  const hasHan = HAN_RE.test(t);
  const hasTrad = TRAD_RE.test(t);
  const hasSimp = SIMP_RE.test(t);
  if (cfg.punct && ZH_PUNCT_RE.test(t)) return 'punct';
  if (cfg.trad && hasTrad) return 'trad';
  if (cfg.simp && (hasSimp || (hasHan && !hasTrad))) return 'simp';
  if (cfg.regex) {
    const lines = cfg.regex.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const p = lines[i].trim();
      if (!p) continue;
      try {
        if (new RegExp(p, 'iu').test(t)) return `custom:${i + 1}`;
      } catch {
        /* 保存时已校验；这里忽略非法行 */
      }
    }
  }
  return null;
}
