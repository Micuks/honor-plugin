import lodash from "lodash";
import ProficiencyData from "./ProficiencyData.js";
import UserStore from "../../model/UserStore.js";
import Render from "../../components/Render.js";
import HeroAlias from "../../model/HeroAlias.js";

// 平台别名映射
const OS_MAP = {
  "安卓": "a", "安": "a", "android": "a", "a": "a",
  "苹果": "i", "果": "i", "ios": "i", "i": "i",
  "华为": "a", "huawei": "a",
};

const CLIENT_MAP = {
  "qq": "qq", "q": "qq", "QQ": "qq",
  "微信": "wx", "wx": "wx", "微": "wx", "v": "wx", "vx": "wx",
  "w": "wx",
};

/**
 * 解析平台字符串 → API 参数
 * 输入: "安卓qq" / "iosv" / "苹果微信" / "aqq" / ...
 * 输出: "aqq" / "awx" / "iqq" / "iwx"
 */
function parsePlatform(str) {
  if (!str) return null;
  str = str.trim().toLowerCase();

  // 直接匹配短格式
  if (["aqq", "awx", "iqq", "iwx"].includes(str)) return str;

  // 拆分: 找第一个匹配 OS 的前缀，剩下的是 client
  let os = null, client = null;

  for (const [key, val] of Object.entries(OS_MAP)) {
    if (str.startsWith(key.toLowerCase())) {
      os = val;
      str = str.slice(key.length);
      break;
    }
  }

  for (const [key, val] of Object.entries(CLIENT_MAP)) {
    if (str === key.toLowerCase() || str === val) {
      client = val;
      break;
    }
  }

  if (os && client) return `${os}${client}`;
  if (os) return `${os}qq`; // 默认 QQ
  return null;
}

// 新版正则: #战力 英雄名 [平台]
const newReg = /^#战力\s+(.+?)(?:\s+([\u4e00-\u9fa5a-zA-Z]+))?$/;

// 未指定且无历史记录时的默认平台
const DEFAULT_FALLBACK_PLATFORM = "aqq";

// 旧版正则（兼容）: #露娜查战力安卓qq / 露娜战力 iosq
const oldReg =
  /^#*([^#\s]+?)\s*(?:honor)?(?:查战力|战力查询|战斗力查询|战力|查询|战斗力)\s*(安卓|安|果|苹果|ios|android|huawei|华为)(qq|q|微信|wx|微|vx|v|w)?$/i;

// 设置平台正则
const setPlatformReg = /^#设置平台\s*(.+)$/;

const ProficiencyQuery = {
  /**
   * #战力 英雄名 [平台] — 新版简洁命令
   */
  async queryNew(e) {
    const match = newReg.exec(e.msg);
    if (!match) return false;

    const heroName = match[1].trim();
    const platformStr = match[2] || null;
    const uid = String(e.user_id);

    // 确定平台: 命令指定(并记住) > 上次查询/用户默认 > 兜底默认(安卓QQ)
    let platform = parsePlatform(platformStr);
    let isFallback = false;
    if (platform) {
      try {
        await UserStore.savePlatform(uid, platform);
      } catch {}
    } else {
      let saved = null;
      try {
        saved = await UserStore.getPlatform(uid);
      } catch {}
      if (saved) {
        platform = saved;
      } else {
        platform = DEFAULT_FALLBACK_PLATFORM;
        isFallback = true;
      }
    }

    await doQuery(e, heroName, platform, { isFallback });
    return true;
  },

  /**
   * 旧版命令兼容: #露娜查战力安卓qq / 露娜战力 iosq
   */
  async queryOld(e) {
    const match = oldReg.exec(e.msg);
    if (!match) return false;

    const heroName = match[1].trim();
    const osRaw = String(match[2] || "").toLowerCase();
    const clientRaw = String(match[3] || "").toLowerCase();
    const os = ["安卓", "安", "android", "华为", "huawei"].includes(osRaw) ? "a" : "i";
    const client = !clientRaw || ["qq", "q"].includes(clientRaw) ? "qq" : "wx";
    const platform = `${os}${client}`;

    try {
      await UserStore.savePlatform(String(e.user_id), platform);
    } catch {}

    await doQuery(e, heroName, platform);
    return true;
  },

  /**
   * #设置平台 安卓qq
   */
  async setPlatform(e) {
    const match = setPlatformReg.exec(e.msg);
    if (!match) return false;

    const platform = parsePlatform(match[1]);
    if (!platform) {
      e.reply("无法识别平台\n支持: 安卓qq / 安卓微信 / 苹果qq / 苹果微信\n简写: aqq / awx / iqq / iwx");
      return true;
    }

    await UserStore.savePlatform(String(e.user_id), platform);

    const names = { aqq: "安卓QQ", awx: "安卓微信", iqq: "苹果QQ", iwx: "苹果微信" };
    e.reply(`默认平台已设为: ${names[platform] || platform}\n现在可以直接: #战力 英雄名`);
    return true;
  },
};

/**
 * 执行查询
 */
async function doQuery(e, heroName, platform, { isFallback = false } = {}) {
  // 别名/错别字 → 官方英雄名
  const resolvedName = await HeroAlias.resolve(heroName);

  const proficiency = await ProficiencyData.getProficiency(resolvedName, platform);
  if (lodash.isEmpty(proficiency) || proficiency.name === undefined) {
    const hint = resolvedName !== heroName ? `（已尝试「${resolvedName}」）` : "";
    e.reply(`没有找到「${heroName}」的战力信息${hint}`);
    return;
  }

  const names = { aqq: "安卓QQ", awx: "安卓微信", iqq: "苹果QQ", iwx: "苹果微信" };
  const baseName = names[platform] || platform;
  const platformName = isFallback ? `${baseName}(默认)` : baseName;

  const rendered = await Render.render("proficiency/index", {
    data: proficiency,
    platformName
  }, { e, scale: 1.4 });

  if (!rendered) {
    let msg = `${proficiency.name}`;
    if (proficiency.alias) msg += `(${proficiency.alias})`;
    msg += ` [${platformName}]\n`;
    msg += `地区: ${proficiency.area} ${proficiency.areaPower}\n`;
    msg += `城市: ${proficiency.city} ${proficiency.cityPower}\n`;
    msg += `省份: ${proficiency.province} ${proficiency.provincePower}\n`;
    msg += `国标: ${proficiency.guobiao}\n`;
    msg += `更新: ${proficiency.updatetime}`;

    e.reply(msg);
  }
  return true;
}

export default ProficiencyQuery;
