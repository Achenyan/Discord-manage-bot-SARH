/* Discord 综合管理 - 单 Bot 版（本地应急）
 * 运行：npm install && npm start（或用 start 脚本一键启动）
 * 配置：config/roles.json（身份组ID）、.env（Token/服务器ID/站点地址）
 * 数据：data/db.json（处罚记录与恢复计划，本地持久化）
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

function log(...a) { console.log(new Date().toISOString(), ...a); }

function loadRoles() {
  try { return JSON.parse(fs.readFileSync(ROLES_FILE, 'utf8')); }
  catch (e) { console.error('读取 config/roles.json 失败：', e.message); return {}; }
}
function loadDb() {
  try {
    const d = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    d.punishments = d.punishments || [];
    d.seq = d.seq || 0;
    return d;
  } catch { return { seq: 0, punishments: [] }; }
}
function saveDb(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const command = new SlashCommandBuilder()
  .setName('处罚')
  .setDescription('对用户执行处罚并公示留档')
  .addUserOption((o) => o.setName('user').setDescription('目标用户').setRequired(true))
  .addStringOption((o) =>
    o.setName('type').setDescription('处罚类型').setRequired(true)
      .addChoices(
        { name: '封禁', value: '封禁' },
        { name: '踢出', value: '踢出' },
        { name: '禁言', value: '禁言' },
        { name: '拔除身份组', value: '拔除身份组' },
        { name: '警告', value: '警告' }
      )
  )
  .addIntegerOption((o) => o.setName('duration').setDescription('处罚持续时间（天；封禁填 0）').setRequired(true).setMinValue(0))
  .addStringOption((o) => o.setName('reason').setDescription('处罚原因').setRequired(true))
  .addAttachmentOption((o) => o.setName('image').setDescription('处罚附图（必填）').setRequired(true));

function hasPermission(member, roles) {
  if (!member) return false;
  if (member.permissions && member.permissions.has(PermissionsBitField.Flags.Administrator)) return true;
  const ids = [roles.adminRoleId, roles.modRoleId].filter(Boolean);
  if (ids.length === 0) {
    const role = member.guild.roles.cache.find((r) => r.name === '版主' || r.name.includes('版主'));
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
    await member.kick(reason);
    result.note = '已踢出';
  } else if (type === '禁言') {
    if (!member) throw new Error('用户不在服务器');
    const s = Math.min(sec || 0, 28 * 86400);
    if (!s) throw new Error('禁言需填写大于 0 的天数');
    await member.timeout(s * 1000, reason);
    result.note = `已禁言 ${days} 天（Timeout 到期自动解除）`;
  } else if (type === '拔除身份组') {
    if (!member) throw new Error('用户不在服务器');
    const notes = [];
    for (const rid of (roles.removeRoleIds || []).filter(Boolean)) {
      try { await member.roles.remove(rid, reason); result.removedRoles.push(rid); notes.push('移除身份组成功'); }
      catch (e) { notes.push('移除身份组失败：' + e.message); }
    }
    if (roles.violatorRoleId) {
      try { await member.roles.add(roles.violatorRoleId, reason); result.addedRole = roles.violatorRoleId; notes.push('添加违例者身份组成功'); }
      catch (e) { notes.push('添加违例者身份组失败：' + e.message); }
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
    await guild.commands.set([command.toJSON()]);
    log(`已在服务器「${guild.name}」注册 /处罚 指令`);
  } catch (e) { console.error('注册指令失败：', e.message); }
  setInterval(() => runRestores().catch((e) => console.error('runRestores', e.message)), 60 * 1000);
  runRestores().catch(() => {});
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== '处罚') return;

  const roles = loadRoles();
  if (!hasPermission(interaction.member, roles)) {
    return interaction.reply({ content: '你没有使用 /处罚 的权限（需要「管理」或「版主」身份组）', ephemeral: true });
  }
  const user = interaction.options.getUser('user', true);
  const type = interaction.options.getString('type', true);
  const days = interaction.options.getInteger('duration', true);
  const reason = interaction.options.getString('reason', true);
  const image = interaction.options.getAttachment('image', true);

  if (!reason.trim()) return interaction.reply({ content: '请填写处罚原因', ephemeral: true });
  if (type === '禁言' && (!days || days <= 0)) return interaction.reply({ content: '禁言必须填写大于 0 的天数', ephemeral: true });
  if (type === '拔除身份组' && !(roles.removeRoleIds || []).filter(Boolean).length) {
    return interaction.reply({ content: '请在 config/roles.json 配置 removeRoleIds', ephemeral: true });
  }

  await interaction.deferReply({ ephemeral: true });
  const guild = interaction.guild;
  let member = null;
  try { member = await guild.members.fetch(user.id); } catch { member = null; }

  let outcome;
  try {
    outcome = await executePunish(guild, member, user.id, type, days, reason, roles);
  } catch (e) {
    return interaction.editReply({ content: `执行失败：${e.message}` });
  }
  const { result, sec } = outcome;

  // 记录（本地持久化）
  const now = Date.now();
  const db = loadDb();
  db.seq += 1;
  db.punishments.push({
    id: db.seq,
    userId: user.id,
    userName: user.username,
    type,
    reason,
    days,
    createdAt: new Date(now).toISOString(),
    expiresAt: sec ? new Date(now + sec * 1000).toISOString() : null,
    status: 'ACTIVE',
    removedRoles: result.removedRoles,
    addedRole: result.addedRole,
    restored: false,
    note: result.note,
  });
  saveDb(db);

  // 留档
  const site = process.env.SITE_URL || '';
  const typeDuration = type === '封禁' ? '封禁' : `${type}${days > 0 ? ` ${days}天` : ''}`;
  const content = `处罚留档：<@${user.id}> 因${reason}，${typeDuration}，望各位引以为戒，具体处罚请打开[处罚公示栏](${site})查看`;
  const payload = { content, allowedMentions: { parse: ['users'] } };
  if (image) payload.embeds = [{ image: { url: image.url } }];
  let archived = false;
  try { await interaction.channel.send(payload); archived = true; }
  catch (e) { console.error('发送留档失败：', e.message); }

  await interaction.editReply({
    content: `已对 <@${user.id}> 执行【${typeDuration}】：${result.note}${result.removedRoles.length ? `；已移除 ${result.removedRoles.length} 个身份组` : ''}${archived ? '；已发送留档' : ''}`,
  });
});

async function runRestores() {
  const db = loadDb();
  let changed = false;
  for (const r of db.punishments) {
    if (r.type !== '拔除身份组' || r.restored) continue;
    const due = (r.status === 'ENDED' || r.status === 'REVOKED') || (r.status === 'ACTIVE' && r.expiresAt && Date.parse(r.expiresAt) <= Date.now());
    if (!due) continue;
    try {
      const guild = await client.guilds.fetch(process.env.GUILD_ID);
      const member = await guild.members.fetch(r.userId).catch(() => null);
      if (member) {
        for (const rid of (r.removedRoles || [])) await member.roles.add(rid).catch((e) => console.error('恢复添加角色失败', rid, e.message));
        if (r.addedRole) await member.roles.remove(r.addedRole).catch((e) => console.error('恢复移除违例者角色失败', e.message));
      }
    } catch (e) { console.error('恢复异常：', e.message); }
    r.restored = true;
    r.restoredAt = new Date().toISOString();
    changed = true;
    log(`已恢复处罚 #${r.id} 用户 ${r.userName}`);
  }
  if (changed) saveDb(db);
}

process.on('unhandledRejection', (e) => console.error('unhandledRejection:', e));
client.login(process.env.DISCORD_TOKEN).catch((e) => { console.error('登录失败：', e.message); process.exit(1); });
