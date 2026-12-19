import { createCanvas, CanvasRenderingContext2D } from 'canvas';
import { GeminiUsageReport } from './geminiUsage';

const FONT_FAMILY = '"Noto Sans CJK TC", "Microsoft JhengHei", "PingFang TC", sans-serif';

const THEME = {
  bg: '#0d0f14',
  card: '#151821',
  cardBorder: '#232838',
  textPrimary: '#f1f5f9',
  textSecondary: '#94a3b8',
  textMuted: '#64748b',
  greenBg: '#123524',
  greenText: '#34d399',
  blue: '#2563eb',
  blueLight: '#3b82f6',
  orange: '#f97316',
  teal: '#14b8a6',
  track: '#1f2536',
  pillBg: '#1e2433',
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatUsd(n?: number): string {
  if (typeof n !== 'number' || Number.isNaN(n)) return '$0.00';
  if (n > 0 && n < 0.01) return `$${n.toFixed(3)}`;
  return `$${n.toFixed(2)}`;
}

export function renderGeminiDashboardPng(report: GeminiUsageReport): Buffer {
  const width = 880;
  const pad = 28;
  const innerW = width - pad * 2;

  const quotas = report.quotaBuckets && report.quotaBuckets.length > 0
    ? report.quotaBuckets
    : [
        {
          label: 'Gemini 整體額度',
          usedPercent:
            typeof report.overallRemainingPercent === 'number'
              ? Math.max(0, 100 - report.overallRemainingPercent)
              : 0,
          resetText: '依方案週期重設',
          tokens: report.totalTokens,
          costUsd: report.estimatedCostUsd,
        },
      ];

  const models = report.models.slice(0, 5);

  const headerH = 68;
  const quotaCardH = 74 + quotas.length * 58;
  const summaryCardH = 190;
  const modelCardH = models.length > 0 ? 72 + models.length * 46 : 0;
  const gap = 16;

  const totalH =
    pad +
    headerH +
    quotaCardH +
    gap +
    summaryCardH +
    (modelCardH > 0 ? gap + modelCardH : 0) +
    36;

  const canvas = createCanvas(width, totalH);
  const ctx = canvas.getContext('2d');

  // 背景
  ctx.fillStyle = THEME.bg;
  ctx.fillRect(0, 0, width, totalH);

  let y = pad;

  // 1. 頂部標題列
  ctx.fillStyle = THEME.textPrimary;
  ctx.font = `bold 24px ${FONT_FAMILY}`;
  ctx.fillText('Gemini 每日使用額度與用量監控', pad, y + 28);

  const accountLabel = report.accounts[0]?.account || '預設帳戶';
  const planLabel = report.accounts[0]?.plan || 'Antigravity';
  ctx.fillStyle = THEME.textSecondary;
  ctx.font = `14px ${FONT_FAMILY}`;
  ctx.fillText(`${accountLabel}  ·  ${planLabel}`, pad, y + 52);

  // 右上角狀態膠囊
  const statusText = report.ok ? '● 監控中' : '● 未連線';
  ctx.font = `bold 13px ${FONT_FAMILY}`;
  const statusW = ctx.measureText(statusText).width + 26;
  drawRoundedRect(ctx, width - pad - statusW, y + 6, statusW, 30, 15);
  ctx.fillStyle = report.ok ? THEME.greenBg : '#3b1d1d';
  ctx.fill();
  ctx.fillStyle = report.ok ? THEME.greenText : '#f87171';
  ctx.fillText(statusText, width - pad - statusW + 13, y + 26);

  y += headerH;

  // 若尚未取得資料，繪製錯誤提示卡片
  if (!report.ok) {
    drawRoundedRect(ctx, pad, y, innerW, 180, 14);
    ctx.fillStyle = THEME.card;
    ctx.fill();
    ctx.strokeStyle = THEME.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = '#fbbf24';
    ctx.font = `bold 18px ${FONT_FAMILY}`;
    ctx.fillText('⚠️ 尚未取得 Gemini 額度資料', pad + 24, y + 44);

    ctx.fillStyle = THEME.textSecondary;
    ctx.font = `14px ${FONT_FAMILY}`;
    const msg = report.errorMessage || '請確認容器內 agy CLI 已完成 Google 登入。';
    const lines = msg.split('\n').slice(0, 4);
    lines.forEach((line, idx) => {
      ctx.fillText(line.slice(0, 78), pad + 24, y + 82 + idx * 24);
    });

    return canvas.toBuffer('image/png');
  }

  // 2. 可用額度卡片
  drawRoundedRect(ctx, pad, y, innerW, quotaCardH, 14);
  ctx.fillStyle = THEME.card;
  ctx.fill();
  ctx.strokeStyle = THEME.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = THEME.textPrimary;
  ctx.font = `bold 17px ${FONT_FAMILY}`;
  ctx.fillText('可用額度', pad + 22, y + 34);

  ctx.fillStyle = THEME.textSecondary;
  ctx.font = `14px ${FONT_FAMILY}`;
  const planW = ctx.measureText(planLabel).width;
  ctx.fillText(planLabel, width - pad - 22 - planW, y + 34);

  let qy = y + 66;
  for (const q of quotas) {
    ctx.fillStyle = THEME.textPrimary;
    ctx.font = `bold 15px ${FONT_FAMILY}`;
    ctx.fillText(q.label, pad + 22, qy);

    const labelW = ctx.measureText(q.label).width;
    const subParts: string[] = [];
    if (typeof q.tokens === 'number' && q.tokens > 0) {
      subParts.push(formatCompactTokens(q.tokens));
    }
    if (typeof q.costUsd === 'number' && q.costUsd > 0) {
      subParts.push(`(${formatUsd(q.costUsd)})`);
    }
    if (subParts.length > 0) {
      ctx.fillStyle = THEME.textMuted;
      ctx.font = `13px ${FONT_FAMILY}`;
      ctx.fillText(`· ${subParts.join(' ')}`, pad + 30 + labelW, qy);
    }

    const rightText = `${q.resetText || '週期重設'}  ·  已用 ${q.usedPercent.toFixed(1)}%`;
    ctx.fillStyle = THEME.textSecondary;
    ctx.font = `13px ${FONT_FAMILY}`;
    const rw = ctx.measureText(rightText).width;
    ctx.fillText(rightText, width - pad - 22 - rw, qy);

    // 進度條
    const barX = pad + 22;
    const barY = qy + 12;
    const barW = innerW - 44;
    const barH = 9;
    drawRoundedRect(ctx, barX, barY, barW, barH, 4.5);
    ctx.fillStyle = THEME.track;
    ctx.fill();

    const pct = Math.max(0, Math.min(100, q.usedPercent));
    if (pct > 0) {
      const fillW = Math.max(8, (barW * pct) / 100);
      drawRoundedRect(ctx, barX, barY, fillW, barH, 4.5);
      ctx.fillStyle = pct >= 85 ? '#ef4444' : THEME.blue;
      ctx.fill();
    }

    qy += 58;
  }

  y += quotaCardH + gap;

  // 3. 用量統計卡片
  drawRoundedRect(ctx, pad, y, innerW, summaryCardH, 14);
  ctx.fillStyle = THEME.card;
  ctx.fill();
  ctx.strokeStyle = THEME.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = THEME.textPrimary;
  ctx.font = `bold 17px ${FONT_FAMILY}`;
  ctx.fillText('用量統計', pad + 22, y + 34);

  const colW = (innerW - 44) / 3;
  const kpiY = y + 66;

  // 總 Token
  ctx.fillStyle = THEME.textSecondary;
  ctx.font = `13px ${FONT_FAMILY}`;
  ctx.fillText('總 Token', pad + 22, kpiY);
  ctx.fillStyle = THEME.textPrimary;
  ctx.font = `bold 26px ${FONT_FAMILY}`;
  const tokStr = formatCompactTokens(report.totalTokens);
  ctx.fillText(tokStr, pad + 22, kpiY + 34);
  if (typeof report.callCount === 'number') {
    const tw = ctx.measureText(tokStr).width;
    ctx.fillStyle = THEME.textSecondary;
    ctx.font = `13px ${FONT_FAMILY}`;
    ctx.fillText(`${report.callCount} 次`, pad + 30 + tw, kpiY + 34);
  }

  // 預估費用
  ctx.fillStyle = THEME.textSecondary;
  ctx.font = `13px ${FONT_FAMILY}`;
  ctx.fillText('預估費用', pad + 22 + colW, kpiY);
  ctx.fillStyle = THEME.blueLight;
  ctx.font = `bold 26px ${FONT_FAMILY}`;
  ctx.fillText(formatUsd(report.estimatedCostUsd), pad + 22 + colW, kpiY + 34);

  // 快取命中率
  ctx.fillStyle = THEME.textSecondary;
  ctx.font = `13px ${FONT_FAMILY}`;
  ctx.fillText('快取命中率', pad + 22 + colW * 2, kpiY);
  const hitRate = report.cacheHitRate ?? 0;
  ctx.fillStyle = THEME.blueLight;
  ctx.font = `bold 26px ${FONT_FAMILY}`;
  ctx.fillText(`${hitRate.toFixed(1)}%`, pad + 22 + colW * 2, kpiY + 34);

  // 新輸入 / 快取讀取 / 輸出用量 堆疊比例條
  const inTok = report.inputTokens ?? 0;
  const cacheTok = report.cachedTokens ?? 0;
  const outTok = report.outputTokens ?? 0;
  const sumTok = inTok + cacheTok + outTok;

  const legY = y + 132;
  const inPct = sumTok > 0 ? (inTok / sumTok) * 100 : 0;
  const cachePct = sumTok > 0 ? (cacheTok / sumTok) * 100 : 0;
  const outPct = sumTok > 0 ? (outTok / sumTok) * 100 : 0;

  const items = [
    { label: `● 新輸入 ${formatCompactTokens(inTok)} (${inPct.toFixed(1)}%)`, color: THEME.orange },
    { label: `● 快取讀取 ${formatCompactTokens(cacheTok)} (${cachePct.toFixed(1)}%)`, color: THEME.blueLight },
    { label: `● 輸出用量 ${formatCompactTokens(outTok)} (${outPct.toFixed(1)}%)`, color: THEME.teal },
  ];

  items.forEach((it, i) => {
    ctx.fillStyle = it.color;
    ctx.font = `13px ${FONT_FAMILY}`;
    ctx.fillText(it.label, pad + 22 + colW * i, legY);
  });

  const sBarX = pad + 22;
  const sBarY = legY + 14;
  const sBarW = innerW - 44;
  const sBarH = 10;
  drawRoundedRect(ctx, sBarX, sBarY, sBarW, sBarH, 5);
  ctx.fillStyle = THEME.track;
  ctx.fill();

  if (sumTok > 0) {
    let curX = sBarX;
    const segs = [
      { pct: inPct, color: THEME.orange },
      { pct: cachePct, color: THEME.blueLight },
      { pct: outPct, color: THEME.teal },
    ];
    for (const seg of segs) {
      if (seg.pct <= 0) continue;
      const w = (sBarW * seg.pct) / 100;
      ctx.fillStyle = seg.color;
      ctx.fillRect(curX, sBarY, w, sBarH);
      curX += w;
    }
  }

  y += summaryCardH + gap;

  // 4. 模型排行卡片
  if (models.length > 0) {
    drawRoundedRect(ctx, pad, y, innerW, modelCardH, 14);
    ctx.fillStyle = THEME.card;
    ctx.fill();
    ctx.strokeStyle = THEME.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = THEME.textPrimary;
    ctx.font = `bold 17px ${FONT_FAMILY}`;
    ctx.fillText(`模型排行 (${models.length})`, pad + 22, y + 34);

    const modelTotal = models.reduce((s, m) => s + (m.tokens || 0), 0);
    let my = y + 66;
    for (const m of models) {
      const ratio = modelTotal > 0 ? (m.tokens / modelTotal) * 100 : 0;

      ctx.fillStyle = THEME.textPrimary;
      ctx.font = `bold 15px ${FONT_FAMILY}`;
      ctx.fillText(m.model, pad + 22, my);

      const rightStr = `${ratio.toFixed(1)}%   ${formatCompactTokens(m.tokens)}${
        typeof m.costUsd === 'number' ? `   ${formatUsd(m.costUsd)}` : ''
      }`;
      ctx.fillStyle = THEME.greenText;
      ctx.font = `bold 14px ${FONT_FAMILY}`;
      const rw = ctx.measureText(rightStr).width;
      ctx.fillText(rightStr, width - pad - 22 - rw, my);

      const mBarX = pad + 22;
      const mBarY = my + 10;
      const mBarW = innerW - 44;
      drawRoundedRect(ctx, mBarX, mBarY, mBarW, 6, 3);
      ctx.fillStyle = THEME.track;
      ctx.fill();
      if (ratio > 0) {
        drawRoundedRect(ctx, mBarX, mBarY, Math.max(6, (mBarW * ratio) / 100), 6, 3);
        ctx.fillStyle = THEME.blueLight;
        ctx.fill();
      }

      my += 46;
    }

    y += modelCardH;
  }

  // 底部時間戳記
  const timeStr = new Date(report.updatedAt).toLocaleString('zh-TW', {
    timeZone: process.env.TZ || 'Asia/Taipei',
    hour12: false,
  });
  ctx.fillStyle = THEME.textMuted;
  ctx.font = `12px ${FONT_FAMILY}`;
  ctx.fillText(`更新時間：${timeStr} (Asia/Taipei)`, pad, y + 24);

  return canvas.toBuffer('image/png');
}
