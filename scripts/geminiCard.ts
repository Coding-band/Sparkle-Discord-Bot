import { createCanvas, CanvasRenderingContext2D } from 'canvas';
import { GeminiQuotaBucket, GeminiUsageReport } from './geminiUsage';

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
  track: '#1f2536',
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
          },
        ];

  const headerH = 68;
  const quotaRowH = 56;
  const quotaCardH = 64 + quotas.length * quotaRowH + 10;

  const totalH = report.ok
    ? pad + headerH + quotaCardH + 44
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

  // 2. 可用額度明細卡片
  drawRoundedRect(ctx, pad, y, innerW, quotaCardH, 14);
  ctx.fillStyle = THEME.card;
  ctx.fill();
  ctx.strokeStyle = THEME.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = THEME.textPrimary;
  ctx.font = `bold 17px ${FONT_FAMILY}`;
  ctx.fillText('可用額度明細', pad + 22, y + 34);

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
    const barY = qy + 12;
    const barW = innerW - 58;
    const barH = 9;
    drawRoundedRect(ctx, barX, barY, barW, barH, 4.5);
    ctx.fillStyle = THEME.track;
    ctx.fill();

    if (pct > 0) {
      const fillW = Math.max(8, (barW * pct) / 100);
      drawRoundedRect(ctx, barX, barY, fillW, barH, 4.5);
      ctx.fillStyle = pct >= 85 ? '#ef4444' : color;
      ctx.fill();
    }

    qy += quotaRowH;
  });

  y += quotaCardH;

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
