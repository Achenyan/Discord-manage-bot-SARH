/* Discord 综合管理 - 单 Bot 版（本地应急）
 * 运行：npm install && npm start（或用 start 脚本一键启动）
 * 配置：config/roles.json（身份组/申诉频道ID）、.env（Token/服务器ID/站点地址）
 * 数据：data/db.json（处罚记录、申诉、投票，本地持久化）
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  Client,
  GatewayIntentBits,
  PermissionsBitField,
  SlashCommandBuilder,
} = require('discord.js');

const ROOT = path.join(__dirname, '..');
const ROLES_FILE = path.join(ROOT, 'config', 'roles.json');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const TYPE_NAME = { KICK: '踢出', WARN: '警告', MUTE: '禁言', UNROLE: '拔除身份组', CUSTOM: '自定义' };

function log(...a) { console.log(new Date().toISOString(), ...a); }

function loadRoles() {
  try { return JSON.parse(fs.readFileSync(ROLES_FILE, 'utf8')); }
  catch (e) { console.error('读取 config/roles.json 失败：', e.message); return {}; }
}
function loadDb() {
  try {
    const d = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    d.punishments = d.punishments || [];
    d.appeals = d.appeals || [];
    d.appealGrants = d.appealGrants || [];
    d.seq = d.seq || 0;
    d.appealSeq = d.appealSeq || 0;
    return d;
  } catch { return { seq: 0, appealSeq: 0, punishments: [], appeals: [], appealGrants: [] }; }
}
function saveDb(db) { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const punishCommand = new SlashCommandBuilder()
  .setName('处罚').setDescription('对用户执行处罚并公示留档')
  .addUserOption((o) => o.setName('user').setDescription('目标用户').setRequired(true))
  .addStringOption((o) => o.setName('type').setDescription('处罚类型').setRequired(true)
    .addChoices({ name: '封禁', value: '封禁' }, { name: '踢出', value: '踢出' }, { name: '禁言', value: '禁言' }, { name: '拔除身份组', value: '拔除身份组' }, { name: '警告', value: '警告' }))
  .addIntegerOption((o) => o.setName('duration').setDescription('处罚持续时间（天；封禁填 0）').setRequired(true).setMinValue(0))
  .addStringOption((o) => o.setName('reason').setDescription('处罚原因').setRequired(true))
  .addAttachmentOption((o) => o.setName('image').setDescription('处罚附图（必填）').setRequired(true));

const appealCommand = new SlashCommandBuilder()
  .setName('申诉').setDescription('对「警告」或「拔除身份组」处罚发起申诉（每人每月一次）')
  .addStringOption((o) => o.setName('record').setDescription('要申诉的处罚记录（输入选择）').setRequired(true).setAutocomplete(true))
  .addStringOption((o) => o.setName('reason').setDescription('申诉原因').setRequired(true))
  .addAttachmentOption((o) => o.setName('evidence').setDescription('申诉证据 图1（可选）').setRequired(false))
  .addAttachmentOption((o) => o.setName('evidence2').setDescription('申诉证据 图2（可选）').setRequired(false))
  .addAttachmentOption((o) => o.setName('evidence3').setDescription('申诉证据 图3（可选）').setRequired(false))
  .addAttachmentOption((o) => o.setName('evidence4').setDescription('申诉证据 图4（可选）').setRequired(false))
  .addAttachmentOption((o) => o.setName('evidence5').setDescription('申诉证据 图5（可选）').setRequired(false));

function hasPermission(member, roles) {
  if (!member) return false;
  if (member.permissions && member.permissions.has(PermissionsBitField.Flags.Administrator)) return true;
  const ids = [roles.adminRoleId, roles.modRoleId].filter(Boolean);
  if (ids.length === 0) {
    const role = member.guild.roles.cache.find((r) => r.name === '版主');
    return !!(role && member.roles.cache.has(role.id));
  }
  return ids.some((id) => member.roles.cache.has(id));
}

async function executePunish(guild, member, userId, type, days, reason, roles) {
  const result = { note: '', removedRoles: [], addedRole: null };
  const sec = days > 0 ? days * 86400 : 0;
  if (type === '封禁') {
    await guild.bans.create(userId, { reason }).catch((e) => { throw new Error('封禁失败：' + e.message); });
    result.note = '已封禁（移出并禁止再加入）';
  } else if (type === '踢出') {
    if (!member) throw new Error('用户不在服务器');
    await member.kick(reason); result.note = '已踢出';
  } else if (type === '禁言') {
    if (!member) throw new Error('用户不在服务器');
    const s = Math.min(sec || 0, 28 * 86400);
    if (!s) throw new Error('禁言需填写大于 0 的天数');
    await member.timeout(s * 1000, reason); result.note = `已禁言 ${days} 天（Timeout 到期自动解除）`;
  } else if (type === '拔除身份组') {
    if (!member) throw new Error('用户不在服务器');
    const notes = [];
    for (const rid of (roles.removeRoleIds || []).filter(Boolean)) {
      if (!member.roles.cache.has(rid)) { notes.push('身份组本就不存在，跳过'); continue; }
      try { await member.roles.remove(rid, reason); result.removedRoles.push(rid); notes.push('移除身份组成功'); }
      catch (e) { notes.push('移除身份组失败：' + e.message); }
    }
    if (roles.violatorRoleId) {
      if (member.roles.cache.has(roles.violatorRoleId)) { notes.push('违例者身份组已存在，跳过'); }
      else {
        try { await member.roles.add(roles.violatorRoleId, reason); result.addedRole = roles.violatorRoleId; notes.push('添加违例者身份组成功'); }
        catch (e) { notes.push('添加违例者身份组失败：' + e.message); }
      }
    }
    result.note = notes.join('，') || '未配置角色，仅记录';
  } else if (type === '警告') {
    result.note = '已记录警告（到期自动结束）';
  }
  return { result, sec };
}

client.once('ready', async () => {
  log(`已登录：${client.user.tag}`);
  const guildId = process.env.GUILD_ID;
  if (!guildId) { console.error('缺少 GUILD_ID，请检查 .env'); process.exit(1); }
  try {
    const guild = await client.guilds.fetch(guildId);
    await guild.commands.set([punishCommand.toJSON(), appealCommand.toJSON()]);
    log(`已在服务器「${guild.name}」注册 /处罚 与 /申诉 指令`);
  } catch (e) { console.error('注册指令失败：', e.message); }
  setInterval(() => { runRestores().catch((e) => console.error('runRestores', e.message)); runAppeals().catch((e) => console.error('runAppeals', e.message)); syncAppealRoles().catch((e) => console.error('syncAppealRoles', e.message)); }, 60 * 1000);
  runRestores().catch(() => {});
  runAppeals().catch(() => {});
  syncAppealRoles().catch(() => {});
});

client.on('interactionCreate', async (interaction) => {
  // 自动补全（申诉记录）
  if (interaction.isAutocomplete()) {
    if (interaction.commandName !== '申诉') return;
    const focused = interaction.options.getFocused(true);
    if (focused.name !== 'record') return interaction.respond([]);
    const db = loadDb();
    const typed = String(focused.value || '').toLowerCase();
    const list = db.punishments.filter((p) => p.userId === interaction.user.id && p.status === 'ACTIVE' && (p.type === '警告' || p.type === '拔除身份组'))
      .filter((p) => !typed || String(p.id).includes(typed) || String(p.reason).toLowerCase().includes(typed))
      .slice(0, 25)
      .map((p) => ({ name: `#${p.id} ${p.type} · ${String(p.createdAt).slice(0, 10)} · ${String(p.reason).slice(0, 40)}`, value: String(p.id) }));
    return interaction.respond(list);
  }

  // 申诉投票按钮
  if (interaction.isButton()) {
    const m = /^appeal:(release|aggravate):(\d+)$/.exec(interaction.customId);
    if (!m) return;
    const db = loadDb();
    const appeal = db.appeals.find((x) => x.id === Number(m[2]));
    if (!appeal || appeal.status !== 'OPEN') return interaction.reply({ content: '该申诉投票已结束', ephemeral: true });
    if (interaction.user.id === appeal.appellantId) return interaction.reply({ content: '被处罚人本人不能参与该申诉投票', ephemeral: true });
    if (Date.parse(appeal.closesAt) <= Date.now()) return interaction.reply({ content: '投票已结束', ephemeral: true });
    if (appeal.votes && appeal.votes[interaction.user.id]) return interaction.reply({ content: '你已经投过票了', ephemeral: true });
    appeal.votes = appeal.votes || {};
    appeal.votes[interaction.user.id] = m[1] === 'release' ? 'RELEASE' : 'AGGRAVATE';
    saveDb(db);
    const t = tally(appeal);
    return interaction.reply({ content: `投票成功：${m[1] === 'release' ? '解除处罚' : '罪加一等'}（当前 解除 ${t.release} ： 罪加一等 ${t.aggravate}）`, ephemeral: true });
  }

  if (!interaction.isChatInputCommand()) return;
  const roles = loadRoles();

  if (interaction.commandName === '处罚') {
    if (!hasPermission(interaction.member, roles)) return interaction.reply({ content: '你没有使用 /处罚 的权限（需要「管理」或「版主」身份组）', ephemeral: true });
    const user = interaction.options.getUser('user', true);
    const type = interaction.options.getString('type', true);
    let days = interaction.options.getInteger('duration', true);
    const reason = interaction.options.getString('reason', true);
    const image = interaction.options.getAttachment('image', true);
    if (type === '禁言' && days > 28) days = 28; // Discord Timeout 上限 28 天
    if (!reason.trim()) return interaction.reply({ content: '请填写处罚原因', ephemeral: true });
    if (type === '禁言' && (!days || days <= 0)) return interaction.reply({ content: '禁言必须填写大于 0 的天数', ephemeral: true });
    if (type === '拔除身份组' && !(roles.removeRoleIds || []).filter(Boolean).length) return interaction.reply({ content: '请在 config/roles.json 配置 removeRoleIds', ephemeral: true });

    await interaction.deferReply({ ephemeral: true });
    let member = null;
    try { member = await interaction.guild.members.fetch(user.id); } catch { member = null; }
    let outcome;
    try { outcome = await executePunish(interaction.guild, member, user.id, type, days, reason, roles); }
    catch (e) { return interaction.editReply({ content: `执行失败：${e.message}` }); }
    const { result, sec } = outcome;

    const now = Date.now();
    const db = loadDb();
    db.seq += 1;
    db.punishments.push({
      id: db.seq, userId: user.id, userName: user.username, type, reason, days,
      createdAt: new Date(now).toISOString(),
      expiresAt: sec ? new Date(now + sec * 1000).toISOString() : null,
      status: 'ACTIVE', removedRoles: result.removedRoles, addedRole: result.addedRole,
      evidenceUrl: image ? image.url : null, restored: false, note: result.note,
    });
    saveDb(db);

    if ((type === '警告' || type === '拔除身份组') && roles.appealRoleId) {
      await grantAppeal(db, interaction.guild, user.id, roles.appealRoleId);
    }

    const site = process.env.SITE_URL || '';
    const typeDuration = type === '封禁' ? '封禁' : `${type}${days > 0 ? ` ${days}天` : ''}`;
    const content = [
      `**处罚公示**`,
      `被处罚人：<@${user.id}>`,
      `处罚种类：${typeDuration}`,
      `原因：${reason}`,
      `本处罚操作人：<@${interaction.user.id}>`,
      `望各位引以为戒，具体请打开[处罚公示栏](${site})查看`,
      `图片留证：${image ? '' : '（无）'}`,
    ].join('\n');
    const payload = { content, allowedMentions: { parse: [], users: [user.id, interaction.user.id] } };
    if (image) payload.embeds = [{ image: { url: image.url } }];
    let archived = false;
    try {
      const targetChannel = roles.archiveChannelId ? await client.channels.fetch(roles.archiveChannelId) : interaction.channel;
      await targetChannel.send(payload);
      archived = true;
    } catch (e) { console.error('发送留档失败：', e.message); }
    return interaction.editReply({ content: `已对 <@${user.id}> 执行【${typeDuration}】：${result.note}${result.removedRoles.length ? `；已移除 ${result.removedRoles.length} 个身份组` : ''}${archived ? '；已发送留档' : ''}` });
  }

  if (interaction.commandName === '申诉') {
    const appealChannel = roles.appealChannelId;
    if (!appealChannel) return interaction.reply({ content: '管理员尚未在 config/roles.json 配置 appealChannelId', ephemeral: true });
    if (interaction.channelId !== appealChannel) return interaction.reply({ content: '请在指定的申诉频道使用 /申诉', ephemeral: true });
    if (roles.appealRoleId && !interaction.member.roles.cache.has(roles.appealRoleId)) return interaction.reply({ content: '你当前没有申诉资格（仅处于「警告 / 拔除身份组」处罚中的用户可申诉）', ephemeral: true });
    const recordVal = interaction.options.getString('record', true);
    const reason = interaction.options.getString('reason', true);
    const evidenceUrls = ['evidence', 'evidence2', 'evidence3', 'evidence4', 'evidence5']
      .map((k) => interaction.options.getAttachment(k)).filter(Boolean).map((a) => a.url);
    if (!reason.trim()) return interaction.reply({ content: '请填写申诉原因', ephemeral: true });
    const db = loadDb();
    const pid = parseInt(recordVal, 10);
    const p = db.punishments.find((x) => x.id === pid);
    if (!p || p.userId !== interaction.user.id) return interaction.reply({ content: '找不到属于你的该处罚记录', ephemeral: true });
    if (p.status !== 'ACTIVE') return interaction.reply({ content: '该处罚不在生效中，无法申诉', ephemeral: true });
    if (p.expiresAt && Date.parse(p.expiresAt) <= Date.now()) return interaction.reply({ content: '该处罚已到期，无法申诉', ephemeral: true });
    if (!(p.type === '警告' || p.type === '拔除身份组')) return interaction.reply({ content: '仅「警告」或「拔除身份组」处罚可申诉', ephemeral: true });
    const now = new Date();
    const sameMonth = db.appeals.some((a) => a.appellantId === interaction.user.id && new Date(a.createdAt).getFullYear() === now.getFullYear() && new Date(a.createdAt).getMonth() === now.getMonth());
    if (sameMonth) return interaction.reply({ content: '你本月已使用过一次申诉，每月仅一次', ephemeral: true });
    if (db.appeals.some((a) => a.punishmentId === pid && a.status === 'OPEN')) return interaction.reply({ content: '该处罚已有进行中的申诉', ephemeral: true });

    await interaction.deferReply({ ephemeral: true });
    db.appealSeq += 1;
    const appeal = {
      id: db.appealSeq, punishmentId: pid, channelId: interaction.channelId, messageId: null,
      appellantId: interaction.user.id, appellantName: interaction.user.username,
      reason, evidenceUrl: evidenceUrls[0] || null, evidenceUrls,
      createdAt: now.toISOString(), closesAt: new Date(now.getTime() + 24 * 3600 * 1000).toISOString(),
      status: 'OPEN', result: null, votes: {},
    };
    db.appeals.push(appeal);
    saveDb(db);
    const embeds = evidenceUrls.slice(0, 9).map((u, i) => ({ title: `申诉证据 ${i + 1}`, image: { url: u } }));
    if (p.evidenceUrl) embeds.push({ title: '处罚留档原件证据', image: { url: p.evidenceUrl } });
    const evidenceLine = evidenceUrls.length ? `（见下图，共 ${evidenceUrls.length} 张）` : '（无）';
    const content = [
      `处罚申诉：<@${interaction.user.id}> 发起了处罚申诉，这是他的申诉原因：${reason}，这是他的申诉证据：${evidenceLine}`,
      `这是处罚留档原件证据：${p.evidenceUrl ? '（见下图）' : '（无）'}`,
      `投票：`, `1，解除处罚`, `2，罪加一等`, `（投票时长：1 天）`,
    ].join('\n');
    const comps = [{ type: 1, components: [
      { type: 2, style: 3, label: '解除处罚', custom_id: `appeal:release:${appeal.id}` },
      { type: 2, style: 4, label: '罪加一等', custom_id: `appeal:aggravate:${appeal.id}` },
    ] }];
    let sent = false;
    try {
      const msg = await interaction.channel.send({ content, embeds, components: comps, allowedMentions: { parse: [], users: [interaction.user.id] } });
      appeal.messageId = msg.id;
      sent = true;
      saveDb(db);
    } catch (e) { console.error('发送申诉消息失败：', e.message); }
    if (!sent) {
      db.appeals = db.appeals.filter((x) => x.id !== appeal.id);
      saveDb(db);
      return interaction.editReply({ content: '申诉公投发布失败，请稍后重试（本次未消耗本月额度）' });
    }
    if (roles.appealRoleId) await revokeAppeal(db, interaction.guild, interaction.user.id, roles.appealRoleId);
    return interaction.editReply({ content: `已发起处罚申诉（#${appeal.id}），投票为期 1 天。你本月已使用申诉资格。` });
  }
});

function tally(appeal) {
  let release = 0, aggravate = 0;
  for (const v of Object.values(appeal.votes || {})) { if (v === 'RELEASE') release++; else if (v === 'AGGRAVATE') aggravate++; }
  return { release, aggravate };
}

async function runRestores() {
  const db = loadDb();
  let changed = false;
  for (const r of db.punishments) {
    if (r.type !== '拔除身份组' || r.restored) continue;
    const due = (r.status === 'ENDED' || r.status === 'REVOKED') || (r.status === 'ACTIVE' && r.expiresAt && Date.parse(r.expiresAt) <= Date.now());
    if (!due) continue;
    let failed = false;
    try {
      const guild = await client.guilds.fetch(process.env.GUILD_ID);
      const member = await guild.members.fetch(r.userId).catch(() => null);
      if (member) {
        for (const rid of (r.removedRoles || [])) {
          try { await member.roles.add(rid); } catch (e) { failed = true; console.error('恢复添加角色失败', rid, e.message); }
        }
        if (r.addedRole) {
          try { await member.roles.remove(r.addedRole); } catch (e) { failed = true; console.error('恢复移除违例者角色失败', e.message); }
        }
      }
    } catch (e) { failed = true; console.error('恢复异常：', e.message); }
    if (failed) { console.error('恢复未完成，将重试 #' + r.id); continue; }
    r.restored = true; r.restoredAt = new Date().toISOString(); changed = true;
    log(`已恢复处罚 #${r.id} 用户 ${r.userName}`);
  }
  if (changed) saveDb(db);
}

let appealsRunning = false;
async function runAppeals() {
  if (appealsRunning) return;
  appealsRunning = true;
  try {
    const db = loadDb();
    let changed = false;
    // 恢复卡在 PROCESSING 的申诉（进程崩溃等），超 10 分钟退回 OPEN
    for (const a of db.appeals) {
      if (a.status === 'PROCESSING' && (!a.processingAt || Date.parse(a.processingAt) < Date.now() - 10 * 60 * 1000)) {
        a.status = 'OPEN'; a.processingAt = null; changed = true;
      }
    }
    for (const a of db.appeals) {
      if (a.status !== 'OPEN' || !a.closesAt || Date.parse(a.closesAt) > Date.now()) continue;
      // 认领，避免重复结算
      a.status = 'PROCESSING'; a.processingAt = new Date().toISOString(); changed = true; saveDb(db);
      const t = tally(a);
      let result;
      if (t.release > t.aggravate) result = 'RELEASE';
      else if (t.aggravate > t.release) result = 'AGGRAVATE';
      else result = 'TIE';
      const p = db.punishments.find((x) => x.id === a.punishmentId);
      try {
        if (result === 'RELEASE') {
          if (!p || p.status !== 'ACTIVE') result = 'NOEFFECT';
          else p.status = 'REVOKED';
        } else if (result === 'AGGRAVATE') {
          if (!p || !p.expiresAt || p.status !== 'ACTIVE') result = 'NOEFFECT';
          else p.expiresAt = new Date(Date.parse(p.expiresAt) + 24 * 3600 * 1000).toISOString();
        }
      } catch (e) {
        // 结算失败：退回 OPEN 供下次重试
        console.error('申诉结果应用失败，将重试：', e.message);
        a.status = 'OPEN';
        saveDb(db);
        continue;
      }
      a.status = 'CLOSED'; a.result = result; a.closedAt = new Date().toISOString(); a.votesRelease = t.release; a.votesAggravate = t.aggravate;
      changed = true;
      if (a.messageId) {
        try {
          const guild = await client.guilds.fetch(process.env.GUILD_ID);
          const ch = await guild.channels.fetch(a.channelId);
          const msg = await ch.messages.fetch(a.messageId);
          const resultText = result === 'RELEASE' ? '解除处罚（申诉通过）' : result === 'AGGRAVATE' ? '罪加一等（原处罚 +1 天）' : result === 'NOEFFECT' ? '维持原判（永久或已结束，无法变更）' : '平票，维持原判';
          await msg.edit({
            content: [`处罚申诉：<@${a.appellantId}> 的申诉投票已结束`, `结果：${resultText}`, `票数：解除处罚 ${t.release} ： 罪加一等 ${t.aggravate}`].join('\n'),
            components: [{ type: 1, components: [
              { type: 2, style: 3, label: '解除处罚', custom_id: `appeal:release:${a.id}`, disabled: true },
              { type: 2, style: 4, label: '罪加一等', custom_id: `appeal:aggravate:${a.id}`, disabled: true },
            ] }],
          });
        } catch (e) { console.error('编辑申诉消息失败：', e.message); }
      }
      log(`申诉 #${a.id} 结算：${result}（解除 ${t.release} / 罪加一等 ${t.aggravate}）`);
    }
    if (changed) saveDb(db);
  } finally {
    appealsRunning = false;
  }
}

async function grantAppeal(db, guild, userId, roleId) {
  try {
    const m = await guild.members.fetch(userId);
    if (!m.roles.cache.has(roleId)) await m.roles.add(roleId);
    db.appealGrants = db.appealGrants || [];
    if (!db.appealGrants.includes(userId)) { db.appealGrants.push(userId); saveDb(db); }
  } catch (e) { console.error('授予申诉资格失败：', e.message); }
}
async function revokeAppeal(db, guild, userId, roleId) {
  let removedOk = false;
  try {
    const m = await guild.members.fetch(userId).catch(() => null);
    if (!m) removedOk = true;
    else if (!m.roles.cache.has(roleId)) removedOk = true;
    else {
      try { await m.roles.remove(roleId); removedOk = true; }
      catch (e) { console.error('移除申诉资格失败：', e.message); }
    }
  } catch (e) { console.error('移除申诉资格失败：', e.message); }
  if (removedOk) { db.appealGrants = (db.appealGrants || []).filter((x) => x !== userId); saveDb(db); }
}
function sameMonth(iso, now) { const d = new Date(iso); return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth(); }
async function syncAppealRoles() {
  const roles = loadRoles();
  const roleId = roles.appealRoleId;
  if (!roleId) return;
  const db = loadDb();
  const now = new Date();
  const eligible = new Set();
  for (const p of db.punishments) {
    if (p.status !== 'ACTIVE') continue;
    if (!(p.type === '警告' || p.type === '拔除身份组')) continue;
    if (p.expiresAt && Date.parse(p.expiresAt) <= now.getTime()) continue;
    if (db.appeals.some((a) => a.appellantId === p.userId && sameMonth(a.createdAt, now))) continue;
    eligible.add(p.userId);
  }
  const current = new Set(db.appealGrants || []);
  let guild;
  try { guild = await client.guilds.fetch(process.env.GUILD_ID); } catch { return; }
  for (const u of current) if (!eligible.has(u)) await revokeAppeal(db, guild, u, roleId);
  for (const u of eligible) if (!current.has(u)) await grantAppeal(db, guild, u, roleId);
}

process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));
client.login(process.env.DISCORD_TOKEN).catch((e) => { console.error('登录失败：', e.message); process.exit(1); });
