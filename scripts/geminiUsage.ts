import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  TextChannel,
} from 'discord.js';
import { renderGeminiDashboardPng } from './geminiCard';
import { ColorConst } from './constants/constants';
import {
  GeminiUsageSnapshot,
  getDueGeminiDmSubscriptions,
  getDueGeminiGuildSubscriptions,
  getGeminiUsageHistory24h,
  markGeminiDmSent,
  markGeminiGuildSent,
  saveGeminiUsageSnapshot,
} from './database';

export const GEMINI_BUTTON_IDS = {
  SUBSCRIBE_DM: 'gemini_dm_subscribe',
  UNSUBSCRIBE_DM: 'gemini_dm_unsubscribe',
} as const;

export interface GeminiModelUsage {
  model: string;
  tokens: number;
  remainingPercent?: number;
  costUsd?: number;
  resetAt?: string;
}

export interface GeminiQuotaBucket {
  id?: string;
  label: string;
  groupKey?: 'gemini' | '3p' | 'other';
  usedPercent: number;
  resetText?: string;
  tokens?: number;
  costUsd?: number;
}

export interface GeminiAccountUsage {
  account: string;
  plan?: string;
  remainingQuotaPercent?: number;
  tokensUsed?: number;
  resetAt?: string;
  models?: GeminiModelUsage[];
}

export interface GeminiUsageReport {
  ok: boolean;
  source: 'api' | 'file' | 'agy' | 'unconfigured' | 'error';
  errorMessage?: string;
  updatedAt: string;
  totalTokens: number;
  overallRemainingPercent?: number;
  estimatedCostUsd?: number;
  cacheHitRate?: number;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  callCount?: number;
  quotaBuckets?: GeminiQuotaBucket[];
  history24h?: GeminiUsageSnapshot[];
  models: GeminiModelUsage[];
  accounts: GeminiAccountUsage[];
}

const execFileAsync = promisify(execFile);

function formatResetCountdown(resetTime?: string): string {
  if (!resetTime) return '依方案週期重設';
  const targetDate = new Date(resetTime);
  const target = targetDate.getTime();
  if (Number.isNaN(target) || target <= 0) return '尚未開始計算';

  const tz = process.env.TZ || 'Asia/Taipei';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(targetDate);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  const datePart = `${get('year')}/${get('month')}/${get('day')} - ${get('hour')}:${get('minute')}`;

  const diffMs = target - Date.now();
  if (diffMs <= 0) return `${datePart} 【即將重置】`;

  const totalMins = Math.floor(diffMs / 60000);
  const totalHours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const hh = String(totalHours).padStart(2, '0');
  const mm = String(mins).padStart(2, '0');
  return `${datePart} 【剩餘 ${hh}小時${mm}分重置】`;
}

function formatBucketLabel(bucketId?: string, groupDescription?: string): {
  label: string;
  groupKey: 'gemini' | '3p' | 'other';
  shortModels: string;
} {
  const id = (bucketId || '').toLowerCase();
  const cleanDesc = (groupDescription || '')
    .replace(/^Models within this group:\s*/i, '')
    .trim();

  if (id === 'gemini-5h') {
    return { label: '5h (Gemini)', groupKey: 'gemini', shortModels: cleanDesc || 'Gemini 系列' };
  }
  if (id === 'gemini-weekly') {
    return { label: '週限 (Gemini)', groupKey: 'gemini', shortModels: cleanDesc || 'Gemini 系列' };
  }
  if (id === '3p-5h') {
    return { label: '5h (Claude & 3P)', groupKey: '3p', shortModels: cleanDesc || 'Claude / 第三方模型' };
  }
  if (id === '3p-weekly') {
    return { label: '週限 (Claude & 3P)', groupKey: '3p', shortModels: cleanDesc || 'Claude / 第三方模型' };
  }

  const groupKey: 'gemini' | '3p' | 'other' = id.includes('gemini')
    ? 'gemini'
    : id.includes('3p') || id.includes('claude')
      ? '3p'
      : 'other';

  return {
    label: bucketId || '額度',
    groupKey,
    shortModels: cleanDesc || '未知模型',
  };
}

function parseAgyAccountJson(
  raw: any,
  fallbackName: string
): { account: GeminiAccountUsage; quotaBuckets: GeminiQuotaBucket[] } {
  const data = raw?.command?.data ?? raw?.data ?? raw;
  const quotaBuckets: GeminiQuotaBucket[] = [];
  const models: GeminiModelUsage[] = [];

  if (Array.isArray(data?.groups)) {
    for (const group of data.groups) {
      const rawDesc = String(group.description || group.id || 'Gemini');
      const cleanDesc = rawDesc.replace(/^Models within this group:\s*/i, '').trim();
      const buckets: any[] = Array.isArray(group.buckets) ? group.buckets : [];

      for (const b of buckets) {
        const frac =
          typeof b.remaining_fraction === 'number'
            ? b.remaining_fraction
            : typeof b.remainingFraction === 'number'
              ? b.remainingFraction
              : typeof b.remaining_percent === 'number'
                ? b.remaining_percent / 100
                : 1;
        const clampedFrac = Math.max(0, Math.min(1, frac));
        const usedPercent = (1 - clampedFrac) * 100;
        const mapped = formatBucketLabel(b.id, rawDesc);

        quotaBuckets.push({
          id: b.id ? String(b.id) : undefined,
          label: mapped.label,
          groupKey: mapped.groupKey,
          usedPercent,
          resetText: formatResetCountdown(b.reset_time || b.resetTime),
          tokens: typeof b.tokens === 'number' ? b.tokens : undefined,
          costUsd: typeof b.costUsd === 'number' ? b.costUsd : undefined,
        });
      }

      if (buckets.length > 0) {
        const minFrac = Math.min(
          ...buckets.map((b: any) =>
            typeof b.remaining_fraction === 'number'
              ? b.remaining_fraction
              : typeof b.remainingFraction === 'number'
                ? b.remainingFraction
                : 1
          )
        );
        models.push({
          model: cleanDesc || String(group.id || 'Gemini'),
          tokens: Number(group.tokens || 0),
          remainingPercent: Math.max(0, Math.min(100, minFrac * 100)),
        });
      }
    }
  } else {
    const rawModels: any[] =
      data?.models || data?.quotas || data?.limits || data?.buckets || [];
    if (Array.isArray(rawModels)) {
      for (const m of rawModels) {
        const remainingPct =
          typeof m.remaining_fraction === 'number'
            ? m.remaining_fraction * 100
            : typeof m.remainingPercent === 'number'
              ? m.remainingPercent
              : typeof m.remaining === 'number'
                ? m.remaining
                : typeof m.percentage === 'number'
                  ? m.percentage
                  : undefined;
        models.push({
          model: String(m.model || m.name || m.id || 'unknown'),
          tokens: Number(m.tokens || m.tokensUsed || m.usedTokens || 0),
          remainingPercent: remainingPct,
          resetAt: m.resetAt || m.resetTime || m.reset_time
            ? String(m.resetAt || m.resetTime || m.reset_time)
            : undefined,
        });
      }
    }
  }

  const tokensUsed =
    typeof data?.tokensUsed === 'number'
      ? data.tokensUsed
      : typeof data?.totalTokens === 'number'
        ? data.totalTokens
        : models.reduce((sum, m) => sum + (m.tokens || 0), 0);

  const avgUsed =
    quotaBuckets.length > 0
      ? quotaBuckets.reduce((s, q) => s + q.usedPercent, 0) / quotaBuckets.length
      : undefined;

  return {
    account: {
      account: String(data?.account || data?.email || data?.user || fallbackName),
      plan: data?.plan || data?.tier ? String(data.plan || data.tier) : undefined,
      remainingQuotaPercent:
        typeof avgUsed === 'number' ? Math.max(0, 100 - avgUsed) : undefined,
      tokensUsed: tokensUsed > 0 ? tokensUsed : undefined,
      models,
    },
    quotaBuckets,
  };
}

async function runAgyUsageForHome(homeDir?: string): Promise<any> {
  const env = homeDir ? { ...process.env, HOME: homeDir } : process.env;
  const { stdout } = await execFileAsync('agy', ['usage', '--json'], {
    env,
    timeout: 15000,
    maxBuffer: 1024 * 1024,
  });
  return JSON.parse(stdout);
}

async function fetchFromAgyCli(): Promise<GeminiUsageReport> {
  const accountsDir = process.env.GEMINI_AGY_ACCOUNTS_DIR?.trim() || '/app/agy-accounts';
  const accounts: GeminiAccountUsage[] = [];
  const allQuotaBuckets: GeminiQuotaBucket[] = [];

  try {
    // 1. 若有多帳戶目錄（每個子資料夾代表一個 Google 帳戶的獨立 HOME/.gemini）
    if (fs.existsSync(accountsDir)) {
      const entries = fs.readdirSync(accountsDir, { withFileTypes: true });
      const subdirs = entries.filter((e) => e.isDirectory());

      for (const dir of subdirs) {
        const accountHome = path.join(accountsDir, dir.name);
        try {
          const raw = await runAgyUsageForHome(accountHome);
          if (process.env.GEMINI_DEBUG === 'true') {
            console.log(`[GeminiUsage] raw (${dir.name}):`, JSON.stringify(raw));
          }
          const parsed = parseAgyAccountJson(raw, dir.name);
          accounts.push(parsed.account);
          allQuotaBuckets.push(...parsed.quotaBuckets);
        } catch (err: any) {
          accounts.push({
            account: dir.name,
            plan: '未登入或讀取失敗',
            resetAt: err?.message ? String(err.message).slice(0, 80) : '請執行 agy login --no-browser',
          });
        }
      }
    }

    // 2. 若沒有子資料夾，則查詢容器預設帳戶 (~/.gemini)
    if (accounts.length === 0) {
      const raw = await runAgyUsageForHome();
      if (process.env.GEMINI_DEBUG === 'true') {
        console.log('[GeminiUsage] raw (default):', JSON.stringify(raw));
      }
      const parsed = parseAgyAccountJson(raw, '預設 Google 帳戶');
      accounts.push(parsed.account);
      allQuotaBuckets.push(...parsed.quotaBuckets);
    }

    // 儲存快照至 SQLite 供過去 24 小時趨勢圖使用
    const findUsed = (id: string) =>
      allQuotaBuckets.find((b) => b.id?.toLowerCase() === id)?.usedPercent ?? null;
    try {
      await saveGeminiUsageSnapshot({
        timestamp: Date.now(),
        gemini_5h_used: findUsed('gemini-5h'),
        gemini_weekly_used: findUsed('gemini-weekly'),
        tp_5h_used: findUsed('3p-5h'),
        tp_weekly_used: findUsed('3p-weekly'),
      });
    } catch (snapErr) {
      console.error('[GeminiUsage] 儲存歷史快照失敗:', snapErr);
    }

    const history24h = await getGeminiUsageHistory24h().catch(() => []);

    return normalizeUsagePayload({
      accounts,
      history24h,
      quotaBuckets:
        allQuotaBuckets.length > 0
          ? allQuotaBuckets
          : accounts[0]?.models?.map((m) => ({
              label: m.model,
              usedPercent:
                typeof m.remainingPercent === 'number'
                  ? Math.max(0, 100 - m.remainingPercent)
                  : 0,
              resetText: m.resetAt || '依方案週期重設',
              tokens: m.tokens,
              costUsd: m.costUsd,
            })),
    }, 'agy');
  } catch (err: any) {
    return {
      ok: false,
      source: 'error',
      errorMessage:
        `執行內置 agy CLI 失敗：${err?.message || String(err)}\n` +
        '請確認已在容器內完成 Google 登入：`docker compose exec sparkle-bot agy login --no-browser`',
      updatedAt: new Date().toISOString(),
      totalTokens: 0,
      models: [],
      accounts: [],
    };
  }
}

function normalizeUsagePayload(raw: any, source: 'api' | 'file' | 'agy'): GeminiUsageReport {
  const accounts: GeminiAccountUsage[] = Array.isArray(raw?.accounts)
    ? raw.accounts.map((acc: any) => ({
        account: String(acc.account || acc.email || acc.name || '未命名帳戶'),
        plan: acc.plan ? String(acc.plan) : undefined,
        remainingQuotaPercent:
          typeof acc.remainingQuotaPercent === 'number'
            ? acc.remainingQuotaPercent
            : typeof acc.remainingPercent === 'number'
              ? acc.remainingPercent
              : undefined,
        tokensUsed: typeof acc.tokensUsed === 'number' ? acc.tokensUsed : undefined,
        resetAt: acc.resetAt ? String(acc.resetAt) : undefined,
        models: Array.isArray(acc.models)
          ? acc.models.map((m: any) => ({
              model: String(m.model || m.name || 'unknown'),
              tokens: Number(m.tokens || m.tokensUsed || 0),
              remainingPercent:
                typeof m.remainingPercent === 'number' ? m.remainingPercent : undefined,
              resetAt: m.resetAt ? String(m.resetAt) : undefined,
            }))
          : undefined,
      }))
    : [];

  let models: GeminiModelUsage[] = Array.isArray(raw?.models)
    ? raw.models.map((m: any) => ({
        model: String(m.model || m.name || 'unknown'),
        tokens: Number(m.tokens || m.tokensUsed || 0),
        remainingPercent:
          typeof m.remainingPercent === 'number' ? m.remainingPercent : undefined,
        resetAt: m.resetAt ? String(m.resetAt) : undefined,
      }))
    : [];

  // 若頂層未提供 models 總表，從各帳戶彙總模型 Token
  if (models.length === 0 && accounts.length > 0) {
    const modelMap = new Map<string, GeminiModelUsage>();
    for (const acc of accounts) {
      for (const m of acc.models || []) {
        const existing = modelMap.get(m.model);
        if (existing) {
          existing.tokens += m.tokens;
        } else {
          modelMap.set(m.model, { ...m });
        }
      }
    }
    models = Array.from(modelMap.values());
  }

  const computedTotalTokens =
    typeof raw?.totalTokens === 'number'
      ? raw.totalTokens
      : models.reduce((sum, m) => sum + (m.tokens || 0), 0) ||
        accounts.reduce((sum, a) => sum + (a.tokensUsed || 0), 0);

  return {
    ok: true,
    source,
    updatedAt: raw?.updatedAt ? String(raw.updatedAt) : new Date().toISOString(),
    totalTokens: computedTotalTokens,
    overallRemainingPercent:
      typeof raw?.overallRemainingPercent === 'number'
        ? raw.overallRemainingPercent
        : undefined,
    estimatedCostUsd:
      typeof raw?.estimatedCostUsd === 'number' ? raw.estimatedCostUsd : undefined,
    cacheHitRate:
      typeof raw?.cacheHitRate === 'number' ? raw.cacheHitRate : undefined,
    inputTokens:
      typeof raw?.inputTokens === 'number' ? raw.inputTokens : undefined,
    cachedTokens:
      typeof raw?.cachedTokens === 'number' ? raw.cachedTokens : undefined,
    outputTokens:
      typeof raw?.outputTokens === 'number' ? raw.outputTokens : undefined,
    callCount:
      typeof raw?.callCount === 'number' ? raw.callCount : undefined,
    quotaBuckets: Array.isArray(raw?.quotaBuckets) ? raw.quotaBuckets : undefined,
    history24h: Array.isArray(raw?.history24h) ? raw.history24h : undefined,
    models,
    accounts,
  };
}

/**
 * 從設定的 API 端點或 JSON 檔案讀取 Gemini 用量報告。
 * 注意：Google Antigravity 未提供無須安裝客戶端的公開雲端 REST API，
 * 需透過 GEMINI_USAGE_API_URL（例如自架橋接端點）或 GEMINI_USAGE_JSON_PATH 提供資料。
 */
export async function fetchGeminiUsageReport(): Promise<GeminiUsageReport> {
  const apiUrl = process.env.GEMINI_USAGE_API_URL?.trim();
  const apiToken = process.env.GEMINI_USAGE_API_TOKEN?.trim();
  const jsonPath = process.env.GEMINI_USAGE_JSON_PATH?.trim();

  if (apiUrl) {
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (apiToken) {
        headers['Authorization'] = `Bearer ${apiToken}`;
      }
      const res = await fetch(apiUrl, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) {
        return {
          ok: false,
          source: 'error',
          errorMessage: `用量 API 回傳 HTTP ${res.status} ${res.statusText}`,
          updatedAt: new Date().toISOString(),
          totalTokens: 0,
          models: [],
          accounts: [],
        };
      }
      const data = await res.json();
      return normalizeUsagePayload(data, 'api');
    } catch (err: any) {
      return {
        ok: false,
        source: 'error',
        errorMessage: `無法連線至用量 API：${err?.message || String(err)}`,
        updatedAt: new Date().toISOString(),
        totalTokens: 0,
        models: [],
        accounts: [],
      };
    }
  }

  if (jsonPath) {
    try {
      if (!fs.existsSync(jsonPath)) {
        return {
          ok: false,
          source: 'error',
          errorMessage: `找不到指定的用量 JSON 檔案：${jsonPath}`,
          updatedAt: new Date().toISOString(),
          totalTokens: 0,
          models: [],
          accounts: [],
        };
      }
      const rawText = fs.readFileSync(jsonPath, 'utf-8');
      const data = JSON.parse(rawText);
      return normalizeUsagePayload(data, 'file');
    } catch (err: any) {
      return {
        ok: false,
        source: 'error',
        errorMessage: `讀取用量 JSON 失敗：${err?.message || String(err)}`,
        updatedAt: new Date().toISOString(),
        totalTokens: 0,
        models: [],
        accounts: [],
      };
    }
  }

  // 預設或明確啟用時，使用容器內置的 agy CLI (agy usage --json)
  if (process.env.GEMINI_USE_AGY_CLI !== 'false') {
    return fetchFromAgyCli();
  }

  return {
    ok: false,
    source: 'unconfigured',
    errorMessage:
      '尚未設定 Gemini 用量資料來源。請啟用內置 agy CLI（GEMINI_USE_AGY_CLI=true），或設定 GEMINI_USAGE_API_URL / GEMINI_USAGE_JSON_PATH。',
    updatedAt: new Date().toISOString(),
    totalTokens: 0,
    models: [],
    accounts: [],
  };
}

function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(2)}M (${tokens.toLocaleString('en-US')})`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(1)}K (${tokens.toLocaleString('en-US')})`;
  }
  return tokens.toLocaleString('en-US');
}

function renderProgressBar(percent: number, length: number = 10): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * length);
  return '█'.repeat(filled) + '░'.repeat(length - filled);
}

function truncateFieldValue(text: string, maxLen: number = 1000): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 15) + '\n...(已截斷)';
}

/** 建立每日 Gemini 用量 Embed 訊息 */
export function buildGeminiUsageEmbed(report: GeminiUsageReport): EmbedBuilder {
  if (!report.ok) {
    return new EmbedBuilder()
      .setColor(0xff9900)
      .setTitle('⚠️ Gemini 每日額度通知（尚未取得資料）')
      .setDescription(
        `${report.errorMessage}\n\n` +
          '> 💡 **提示**：Antigravity 目前未提供無須安裝客戶端的公開雲端查額度 API。' +
          '若需顯示各 Google 帳戶額度，請在有登入 `agy` CLI 的主機上提供用量橋接端點並設定 `GEMINI_USAGE_API_URL`。'
      )
      .setTimestamp();
  }

  const embed = new EmbedBuilder()
    .setColor(ColorConst.EMBED_ANNOUN_COLOR)
    .setTitle('✨ 每日 Gemini 使用額度與 Token 報告')
    .setTimestamp(new Date(report.updatedAt));

  // 1. 總覽
  const overviewLines = [`**總消耗 Token**：\`${formatTokenCount(report.totalTokens)}\``];
  if (typeof report.overallRemainingPercent === 'number') {
    overviewLines.push(
      `**整體剩餘額度**：\`${renderProgressBar(report.overallRemainingPercent)}\` **${report.overallRemainingPercent.toFixed(1)}%**`
    );
  }
  overviewLines.push(`**統計帳戶數**：\`${report.accounts.length}\` 個`);
  embed.setDescription(overviewLines.join('\n'));

  // 2. 模型使用比例與 Token
  if (report.models.length > 0) {
    const modelTotalTokens = report.models.reduce((sum, m) => sum + (m.tokens || 0), 0);
    const modelLines = report.models.map((m) => {
      const ratio = modelTotalTokens > 0 ? (m.tokens / modelTotalTokens) * 100 : 0;
      const ratioPart =
        modelTotalTokens > 0
          ? `${renderProgressBar(ratio, 8)} **${ratio.toFixed(1)}%**｜\`${formatTokenCount(m.tokens)}\` tokens`
          : '';
      const quotaPart =
        typeof m.remainingPercent === 'number'
          ? `剩餘額度 **${m.remainingPercent.toFixed(1)}%**`
          : '';
      const detail = [ratioPart, quotaPart].filter(Boolean).join(' • ') || '無詳細數據';
      return `• **${m.model}**\n  ${detail}`;
    });
    embed.addFields({
      name: '📊 模型使用比例與 Token 統計',
      value: truncateFieldValue(modelLines.join('\n')),
      inline: false,
    });
  }

  // 3. 各 Google 帳戶使用量（保留 Embed field 上限空間）
  if (report.accounts.length > 0) {
    const maxAccounts = Math.min(report.accounts.length, 20);
    for (let i = 0; i < maxAccounts; i++) {
      const acc = report.accounts[i];
      const lines: string[] = [];
      if (acc.plan) {
        lines.push(`方案：\`${acc.plan}\``);
      }
      if (typeof acc.remainingQuotaPercent === 'number') {
        lines.push(
          `剩餘額度：\`${renderProgressBar(acc.remainingQuotaPercent, 8)}\` **${acc.remainingQuotaPercent.toFixed(1)}%**`
        );
      }
      if (typeof acc.tokensUsed === 'number') {
        lines.push(`已用 Token：\`${formatTokenCount(acc.tokensUsed)}\``);
      }
      if (acc.resetAt) {
        lines.push(`重置時間：${acc.resetAt}`);
      }
      if (acc.models && acc.models.length > 0) {
        const accTotal = acc.models.reduce((s, m) => s + (m.tokens || 0), 0);
        const topModels = acc.models
          .slice(0, 3)
          .map((m) => {
            const pct = accTotal > 0 ? ((m.tokens / accTotal) * 100).toFixed(0) : null;
            return pct ? `${m.model} (${pct}%)` : m.model;
          })
          .join(' / ');
        lines.push(`模型：${topModels}`);
      }
      embed.addFields({
        name: `👤 ${acc.account}`,
        value: truncateFieldValue(lines.join('\n') || '無詳細數據', 1000),
        inline: true,
      });
    }
    if (report.accounts.length > maxAccounts) {
      embed.setFooter({
        text: `僅顯示前 ${maxAccounts} 個帳戶（共 ${report.accounts.length} 個）`,
      });
    }
  }

  return embed;
}

/** 頻道訊息附帶的「訂閱 / 取消私訊」互動按鈕 */
export function buildSubscribeActionRow(): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(GEMINI_BUTTON_IDS.SUBSCRIBE_DM)
      .setLabel('訂閱每日私訊通知')
      .setEmoji('📩')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(GEMINI_BUTTON_IDS.UNSUBSCRIBE_DM)
      .setLabel('取消私訊訂閱')
      .setEmoji('🔕')
      .setStyle(ButtonStyle.Secondary)
  );
}

/** 取得目前目標時區（預設 Asia/Taipei）的年月日時分 */
export function getNowInTimezone(timeZone: string = process.env.TZ || 'Asia/Taipei'): {
  dateStr: string;
  hour: number;
  minute: number;
} {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = parseInt(get('hour'), 10) % 24;
  const minute = parseInt(get('minute'), 10);

  return {
    dateStr: `${year}-${month}-${day}`,
    hour,
    minute,
  };
}

/** 建立儀表板 PNG 附件 */
export function buildGeminiUsageAttachment(report: GeminiUsageReport): AttachmentBuilder {
  const pngBuffer = renderGeminiDashboardPng(report);
  return new AttachmentBuilder(pngBuffer, { name: 'gemini-usage.png' });
}

/** 發送 Gemini 用量通知到指定伺服器頻道（Canvas 圖片卡片 + 私訊訂閱按鈕） */
export async function sendGeminiUsageToChannel(
  channel: TextChannel,
  report?: GeminiUsageReport
): Promise<void> {
  const usageReport = report ?? (await fetchGeminiUsageReport());
  const attachment = buildGeminiUsageAttachment(usageReport);
  const row = buildSubscribeActionRow();
  await channel.send({ files: [attachment], components: [row] });
}

/** 發送 Gemini 用量通知給指定使用者的私訊（Canvas 圖片卡片） */
export async function sendGeminiUsageToUser(
  client: Client,
  userId: string,
  report?: GeminiUsageReport
): Promise<void> {
  const usageReport = report ?? (await fetchGeminiUsageReport());
  const attachment = buildGeminiUsageAttachment(usageReport);
  const user = await client.users.fetch(userId);
  await user.send({ files: [attachment] });
}

/** 每分鐘由排程器呼叫，檢查是否有到點且今日尚未發送的伺服器或私訊訂閱 */
export async function dispatchScheduledGeminiUsage(client: Client): Promise<void> {
  const { dateStr, hour, minute } = getNowInTimezone();

  const [dueGuilds, dueDms] = await Promise.all([
    getDueGeminiGuildSubscriptions(hour, minute, dateStr),
    getDueGeminiDmSubscriptions(hour, minute, dateStr),
  ]);

  if (dueGuilds.length === 0 && dueDms.length === 0) {
    return;
  }

  const report = await fetchGeminiUsageReport();

  for (const guildSub of dueGuilds) {
    try {
      const ch = await client.channels.fetch(guildSub.channel_id);
      if (ch && ch.isTextBased() && 'send' in ch) {
        await sendGeminiUsageToChannel(ch as TextChannel, report);
        await markGeminiGuildSent(guildSub.guild_id, dateStr);
      }
    } catch (err) {
      console.error(
        `[GeminiUsage] 發送伺服器 (${guildSub.guild_id}) 頻道 (${guildSub.channel_id}) 通知失敗:`,
        err
      );
    }
  }

  for (const dmSub of dueDms) {
    try {
      await sendGeminiUsageToUser(client, dmSub.user_id, report);
      await markGeminiDmSent(dmSub.user_id, dateStr);
    } catch (err) {
      console.error(`[GeminiUsage] 發送私訊通知給使用者 (${dmSub.user_id}) 失敗:`, err);
    }
  }
}
