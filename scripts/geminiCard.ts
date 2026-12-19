import { createCanvas, CanvasRenderingContext2D } from 'canvas';
import { GeminiQuotaBucket, GeminiUsageReport } from './geminiUsage';

const FONT_FAMILY = '"Noto Sans CJK TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
const USD_TO_HKD = 7.85;

const THEME = {
  bg: '#0d0f14',
  card: '#151821',
  cardBorder: '#232838',
  textPrimary: '#f1f5f9',
  textSecondary: '#94a3b8',
  textMuted: '#64748b',
  greenBg: '#123524',
  greenText: '#34d399',
  track: '#1f2536',
  gridLine: '#1e2433',
};

const BUCKET_COLORS = [
  '#3b82f6', // 5h (Gemini) - 藍
  '#06b6d4', // 週限 (Gemini) - 青
  '#a855f7', // 5h (Claude & 3P) - 紫
  '#f97316', // 週限 (Claude & 3P) - 橘
];

function getBucketColor(bucket: GeminiQuotaBucket, idx: number): string {
  const id = (bucket.id || '').toLowerCase();
  if (id === 'gemini-5h') return BUCKET_COLORS[0];
  if (id === 'gemini-weekly') return BUCKET_COLORS[1];
  if (id === '3p-5h') return BUCKET_COLORS[2];
  if (id === '3p-weekly') return BUCKET_COLORS[3];
  return BUCKET_COLORS[idx % BUCKET_COLORS.length];
}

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

function formatHourLabel(ts: number): string {
  const tz = process.env.TZ || 'Asia/Taipei';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ts));
}

export function renderGeminiDashboardPng(report: GeminiUsageReport): Buffer {
  const width = 900;
  const pad = 28;
  const innerW = width - pad * 2;

  const quotas: GeminiQuotaBucket[] =
    report.quotaBuckets && report.quotaBuckets.length > 0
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

  const headerH = 68;
  const quotaRowH = 54;
  const stackedSectionH = 112;
  const quotaCardH = 66 + quotas.length * quotaRowH + stackedSectionH;
  const trendCardH = 235;
  const gap = 16;

  const totalH = report.ok
    ? pad + headerH + quotaCardH + gap + trendCardH + 46
    : pad + headerH + 200 + 30;

  const canvas = createCanvas(width, totalH);
  const ctx = canvas.getContext('2d');

  // 背景
  ctx.fillStyle = THEME.bg;
  ctx.fillRect(0, 0, width, totalH);

  let y = pad;

  // 1. 頂部標題列
  ctx.fillStyle = THEME.textPrimary;
  ctx.font = `bold 24px ${FONT_FAMILY}`;
  ctx.fillText('Gemini 每日使用額度監控', pad, y + 28);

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
    msg
      .split('\n')
      .slice(0, 4)
      .forEach((line, idx) => {
        ctx.fillText(line.slice(0, 78), pad + 24, y + 82 + idx * 24);
      });

    return canvas.toBuffer('image/png');
  }

  // 2. 可用額度卡片（Point-form 條列 + 累積棒形圖 + 右下方顏色圖例）
  drawRoundedRect(ctx, pad, y, innerW, quotaCardH, 14);
  ctx.fillStyle = THEME.card;
  ctx.fill();
  ctx.strokeStyle = THEME.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = THEME.textPrimary;
  ctx.font = `bold 17px ${FONT_FAMILY}`;
  ctx.fillText('可用額度明細', pad + 22, y + 34);

  ctx.fillStyle = THEME.textSecondary;
  ctx.font = `13px ${FONT_FAMILY}`;
  const hintRight = '1 USD = 7.85 HKD';
  ctx.fillText(hintRight, width - pad - 22 - ctx.measureText(hintRight).width, y + 34);

  let qy = y + 66;
  quotas.forEach((q, idx) => {
    const color = getBucketColor(q, idx);
    const pct = Math.max(0, Math.min(100, q.usedPercent));

    // 左側 Point-form 標題
    ctx.fillStyle = color;
    ctx.font = `bold 15px ${FONT_FAMILY}`;
    ctx.fillText('•', pad + 22, qy);

    ctx.fillStyle = THEME.textPrimary;
    ctx.font = `bold 15px ${FONT_FAMILY}`;
    ctx.fillText(q.label, pad + 36, qy);

    // 右側重置時間 + 已用 %
    const rightText = `${q.resetText || '依方案週期重設'}  ·  已用 ${pct.toFixed(1)}%`;
    ctx.fillStyle = THEME.textSecondary;
    ctx.font = `13px ${FONT_FAMILY}`;
    const rw = ctx.measureText(rightText).width;
    ctx.fillText(rightText, width - pad - 22 - rw, qy);

    // 單項進度條
    const barX = pad + 36;
    const barY = qy + 11;
    const barW = innerW - 58;
    const barH = 8;
    drawRoundedRect(ctx, barX, barY, barW, barH, 4);
    ctx.fillStyle = THEME.track;
    ctx.fill();

    if (pct > 0) {
      const fillW = Math.max(8, (barW * pct) / 100);
      drawRoundedRect(ctx, barX, barY, fillW, barH, 4);
      ctx.fillStyle = pct >= 85 ? '#ef4444' : color;
      ctx.fill();
    }

    qy += quotaRowH;
  });

  // 累積比例棒形圖（上方展示相對總額 %，右下方展示對應顏色模型）
  const stackTitleY = qy + 8;
  ctx.fillStyle = THEME.textSecondary;
  ctx.font = `bold 13px ${FONT_FAMILY}`;
  ctx.fillText('各額度使用佔比（相對總消耗）', pad + 22, stackTitleY);

  const sBarX = pad + 22;
  const sBarY = stackTitleY + 24;
  const sBarW = innerW - 44;
  const sBarH = 12;

  drawRoundedRect(ctx, sBarX, sBarY, sBarW, sBarH, 6);
  ctx.fillStyle = THEME.track;
  ctx.fill();

  const totalUsedSum = quotas.reduce((s, q) => s + Math.max(0, q.usedPercent), 0);
  if (totalUsedSum > 0) {
    let curX = sBarX;
    quotas.forEach((q, idx) => {
      const val = Math.max(0, q.usedPercent);
      if (val <= 0) return;
      const sharePct = (val / totalUsedSum) * 100;
      const segW = (sBarW * sharePct) / 100;
      const color = getBucketColor(q, idx);

      ctx.fillStyle = color;
      ctx.fillRect(curX, sBarY, segW, sBarH);

      // 在棒形圖上方顯示相對總額的 % 數（空間足夠時顯示）
      if (segW >= 42) {
        ctx.fillStyle = THEME.textPrimary;
        ctx.font = `bold 11px ${FONT_FAMILY}`;
        const pctLabel = `${sharePct.toFixed(1)}%`;
        const lw = ctx.measureText(pctLabel).width;
        ctx.fillText(pctLabel, curX + (segW - lw) / 2, sBarY - 6);
      }

      curX += segW;
    });
  } else {
    ctx.fillStyle = THEME.textMuted;
    ctx.font = `11px ${FONT_FAMILY}`;
    ctx.fillText('0.0%', sBarX, sBarY - 6);
  }

  // 卡片左下方：預計使用 Token & HK$
  const footerLineY = sBarY + 38;
  const hkdCost =
    typeof report.estimatedCostUsd === 'number'
      ? report.estimatedCostUsd * USD_TO_HKD
      : undefined;

  ctx.fillStyle = THEME.textSecondary;
  ctx.font = `13px ${FONT_FAMILY}`;
  if (report.totalTokens > 0 || (hkdCost !== undefined && hkdCost > 0)) {
    const tokenText = report.totalTokens > 0 ? `${formatCompactTokens(report.totalTokens)} tokens` : '';
    const costText = hkdCost !== undefined ? `(HK$${hkdCost.toFixed(2)})` : '';
    ctx.fillText(`預計已使用：${[tokenText, costText].filter(Boolean).join(' ')}`, pad + 22, footerLineY);
  } else {
    ctx.fillText('預計已使用：暫無 Token / 費用數據（CLI 僅提供額度 %）', pad + 22, footerLineY);
  }

  // 卡片右下方：對應顏色的模型圖例
  ctx.font = `12px ${FONT_FAMILY}`;
  let legendRightX = width - pad - 22;
  for (let i = quotas.length - 1; i >= 0; i--) {
    const q = quotas[i];
    const color = getBucketColor(q, i);
    const label = q.label;
    const tw = ctx.measureText(label).width;
    const itemW = tw + 22;

    if (legendRightX - itemW < pad + 320) break; // 避免與左下方文字重疊

    legendRightX -= itemW;
    ctx.fillStyle = color;
    ctx.fillText('●', legendRightX, footerLineY);
    ctx.fillStyle = THEME.textSecondary;
    ctx.fillText(label, legendRightX + 14, footerLineY);
  }

  y += quotaCardH + gap;

  // 3. 過去 24 小時額度使用趨勢圖
  drawRoundedRect(ctx, pad, y, innerW, trendCardH, 14);
  ctx.fillStyle = THEME.card;
  ctx.fill();
  ctx.strokeStyle = THEME.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = THEME.textPrimary;
  ctx.font = `bold 17px ${FONT_FAMILY}`;
  ctx.fillText('過去 24 小時額度使用趨勢', pad + 22, y + 34);

  const history = report.history24h || [];
  const chartX = pad + 56;
  const chartY = y + 58;
  const chartW = innerW - 84;
  const chartH = trendCardH - 102;

  // 繪製網格線 (0%, 50%, 100%)
  ctx.strokeStyle = THEME.gridLine;
  ctx.lineWidth = 1;
  [0, 50, 100].forEach((val) => {
    const gy = chartY + chartH - (chartH * val) / 100;
    ctx.beginPath();
    ctx.moveTo(chartX, gy);
    ctx.lineTo(chartX + chartW, gy);
    ctx.stroke();

    ctx.fillStyle = THEME.textMuted;
    ctx.font = `11px ${FONT_FAMILY}`;
    const yLabel = `${val}%`;
    ctx.fillText(yLabel, chartX - 38, gy + 4);
  });

  if (history.length >= 2) {
    const minTs = history[0].timestamp;
    const maxTs = Math.max(history[history.length - 1].timestamp, minTs + 60000);

    const series = [
      { key: 'gemini_5h_used' as const, label: '5h (Gemini)', color: BUCKET_COLORS[0] },
      { key: 'gemini_weekly_used' as const, label: '週限 (Gemini)', color: BUCKET_COLORS[1] },
      { key: 'tp_5h_used' as const, label: '5h (Claude)', color: BUCKET_COLORS[2] },
      { key: 'tp_weekly_used' as const, label: '週限 (Claude)', color: BUCKET_COLORS[3] },
    ];

    for (const s of series) {
      const pts = history
        .map((h) => ({ ts: h.timestamp, val: h[s.key] }))
        .filter((p): p is { ts: number; val: number } => typeof p.val === 'number');
      if (pts.length < 2) continue;

      ctx.strokeStyle = s.color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      pts.forEach((p, i) => {
        const px = chartX + ((p.ts - minTs) / (maxTs - minTs)) * chartW;
        const py = chartY + chartH - (Math.max(0, Math.min(100, p.val)) / 100) * chartH;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // X 軸起訖時間
    ctx.fillStyle = THEME.textMuted;
    ctx.font = `11px ${FONT_FAMILY}`;
    ctx.fillText(formatHourLabel(minTs), chartX, chartY + chartH + 20);
    const endLabel = formatHourLabel(maxTs);
    ctx.fillText(endLabel, chartX + chartW - ctx.measureText(endLabel).width, chartY + chartH + 20);
  } else {
    ctx.fillStyle = THEME.textSecondary;
    ctx.font = `13px ${FONT_FAMILY}`;
    const note = '正在累積 24 小時趨勢資料中（每小時自動採樣一次）';
    const nw = ctx.measureText(note).width;
    ctx.fillText(note, chartX + (chartW - nw) / 2, chartY + chartH / 2 + 5);
  }

  y += trendCardH;

  // 底部時間戳記
  const timeStr = new Date(report.updatedAt).toLocaleString('zh-TW', {
    timeZone: process.env.TZ || 'Asia/Taipei',
    hour12: false,
  });
  ctx.fillStyle = THEME.textMuted;
  ctx.font = `12px ${FONT_FAMILY}`;
  ctx.fillText(`更新時間：${timeStr} (Asia/Taipei)`, pad, y + 26);

  return canvas.toBuffer('image/png');
}
