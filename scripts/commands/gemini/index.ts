import {
  ButtonInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  PermissionFlagsBits,
  TextChannel,
} from 'discord.js';
import { ColorConst } from '../../constants/constants';
import {
  getGeminiDmSubscription,
  getGeminiGuildSubscription,
  upsertGeminiDmSubscription,
  upsertGeminiGuildSubscription,
} from '../../database';
import {
  GEMINI_BUTTON_IDS,
  buildGeminiUsageAttachment,
  buildSubscribeActionRow,
  fetchGeminiUsageReport,
  sendGeminiUsageToChannel,
} from '../../geminiUsage';

function formatTimeHHMM(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function isGuildAdmin(interaction: ChatInputCommandInteraction): boolean {
  const adminList: string[] = process.env.AdminList
    ? JSON.parse(process.env.AdminList)
    : [];
  if (adminList.includes(interaction.user.id)) {
    return true;
  }
  return Boolean(
    interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)
  );
}

export async function handleGeminiConfigCommand(
  interaction: ChatInputCommandInteraction
): Promise<void> {
  if (!interaction.guildId) {
    await interaction.reply({
      content: '此指令僅限在伺服器中使用！',
      ephemeral: true,
    });
    return;
  }

  if (!isGuildAdmin(interaction)) {
    await interaction.reply({
      content: '你沒有權限使用這個指令！（僅限伺服器管理員）',
      ephemeral: true,
    });
    return;
  }

  const subcommand = interaction.options.getSubcommand();

  if (subcommand === '伺服器設定') {
    const existing = await getGeminiGuildSubscription(interaction.guildId);
    const selectedChannel = interaction.options.getChannel('頻道');
    const channelId =
      selectedChannel?.id || existing?.channel_id || interaction.channelId;
    const hour =
      interaction.options.getInteger('小時') ?? existing?.notify_hour ?? 9;
    const minute =
      interaction.options.getInteger('分鐘') ?? existing?.notify_minute ?? 0;
    const enabled = interaction.options.getBoolean('啟用') ?? true;

    await upsertGeminiGuildSubscription(
      interaction.guildId,
      channelId,
      hour,
      minute,
      enabled
    );

    const embed = new EmbedBuilder()
      .setColor(ColorConst.EMBED_ANNOUN_COLOR)
      .setTitle('✅ 已更新伺服器 Gemini 每日通知設定')
      .addFields(
        { name: '狀態', value: enabled ? '🟢 已啟用' : '🔴 已停用', inline: true },
        { name: '通知頻道', value: `<#${channelId}>`, inline: true },
        {
          name: '每日發送時間',
          value: `\`${formatTimeHHMM(hour, minute)}\` (Asia/Taipei)`,
          inline: true,
        }
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }

  if (subcommand === '查看設定') {
    const sub = await getGeminiGuildSubscription(interaction.guildId);
    if (!sub) {
      await interaction.reply({
        content:
          '此伺服器尚未設定每日 Gemini 通知，請使用 `/gemini通知設定 伺服器設定` 來設定。',
        ephemeral: true,
      });
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(ColorConst.EMBED_ANNOUN_COLOR)
      .setTitle('📋 伺服器 Gemini 每日通知設定')
      .addFields(
        {
          name: '狀態',
          value: sub.enabled ? '🟢 已啟用' : '🔴 已停用',
          inline: true,
        },
        { name: '通知頻道', value: `<#${sub.channel_id}>`, inline: true },
        {
          name: '每日發送時間',
          value: `\`${formatTimeHHMM(sub.notify_hour, sub.notify_minute)}\` (Asia/Taipei)`,
          inline: true,
        },
        {
          name: '上次發送日期',
          value: sub.last_sent_date || '尚未發送',
          inline: true,
        }
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }

  if (subcommand === '立即測試') {
    await interaction.deferReply({ ephemeral: true });
    const existing = await getGeminiGuildSubscription(interaction.guildId);
    const selectedChannel = interaction.options.getChannel('頻道');
    const targetChannelId =
      selectedChannel?.id || existing?.channel_id || interaction.channelId;

    try {
      const targetChannel = await interaction.client.channels.fetch(
        targetChannelId
      );
      if (
        !targetChannel ||
        !targetChannel.isTextBased() ||
        !('send' in targetChannel)
      ) {
        await interaction.editReply({
          content: '無法在指定的頻道發送訊息，請確認機器人權限與頻道類型。',
        });
        return;
      }

      await sendGeminiUsageToChannel(targetChannel as TextChannel);
      await interaction.editReply({
        content: `已發送測試通知至 <#${targetChannelId}>！`,
      });
    } catch (err: any) {
      await interaction.editReply({
        content: `發送測試通知失敗：${err?.message || String(err)}`,
      });
    }
  }
}

export async function handleGeminiSubscribeCommand(
  interaction: ChatInputCommandInteraction
): Promise<void> {
  const subcommand = interaction.options.getSubcommand();
  const userId = interaction.user.id;

  if (subcommand === '私訊訂閱') {
    const existing = await getGeminiDmSubscription(userId);
    const hour =
      interaction.options.getInteger('小時') ?? existing?.notify_hour ?? 9;
    const minute =
      interaction.options.getInteger('分鐘') ?? existing?.notify_minute ?? 0;

    await upsertGeminiDmSubscription(userId, hour, minute, true);

    const embed = new EmbedBuilder()
      .setColor(ColorConst.EMBED_ANNOUN_COLOR)
      .setTitle('📩 已訂閱每日 Gemini 額度私訊通知')
      .setDescription(
        `我會在每天 \`${formatTimeHHMM(hour, minute)}\` (Asia/Taipei) 私訊通知你最新的 Gemini 額度與 Token 統計！\n` +
          '> 💡 請確認你的 Discord 帳號允許來自此伺服器成員（機器人）的私人訊息。'
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
    return;
  }

  if (subcommand === '取消訂閱') {
    const existing = await getGeminiDmSubscription(userId);
    if (!existing || !existing.enabled) {
      await interaction.reply({
        content: '你目前沒有訂閱每日私訊通知喔！',
        ephemeral: true,
      });
      return;
    }

    await upsertGeminiDmSubscription(
      userId,
      existing.notify_hour,
      existing.notify_minute,
      false
    );
    await interaction.reply({
      content: '🔕 已取消你的每日 Gemini 額度私訊通知。隨時可以透過 `/gemini訂閱 私訊訂閱` 重新開啟！',
      ephemeral: true,
    });
    return;
  }

  if (subcommand === '訂閱狀態') {
    const sub = await getGeminiDmSubscription(userId);
    if (!sub || !sub.enabled) {
      await interaction.reply({
        content:
          '你目前尚未訂閱每日 Gemini 私訊通知。可使用 `/gemini訂閱 私訊訂閱` 開啟，或點擊伺服器通知訊息下方的訂閱按鈕！',
        ephemeral: true,
      });
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(ColorConst.EMBED_ANNOUN_COLOR)
      .setTitle('📩 你的 Gemini 每日私訊訂閱狀態')
      .addFields(
        { name: '訂閱狀態', value: '🟢 已訂閱', inline: true },
        {
          name: '每日發送時間',
          value: `\`${formatTimeHHMM(sub.notify_hour, sub.notify_minute)}\` (Asia/Taipei)`,
          inline: true,
        },
        {
          name: '上次發送日期',
          value: sub.last_sent_date || '尚未發送',
          inline: true,
        }
      )
      .setTimestamp();

    await interaction.reply({ embeds: [embed], ephemeral: true });
  }
}

export async function handleGeminiButtonInteraction(
  interaction: ButtonInteraction
): Promise<boolean> {
  if (interaction.customId === GEMINI_BUTTON_IDS.SUBSCRIBE_DM) {
    const existing = await getGeminiDmSubscription(interaction.user.id);
    const hour = existing?.notify_hour ?? 9;
    const minute = existing?.notify_minute ?? 0;

    await upsertGeminiDmSubscription(interaction.user.id, hour, minute, true);

    await interaction.reply({
      content:
        `📩 已為你訂閱每日 Gemini 額度私訊通知！\n` +
        `目前排程時間為每天 \`${formatTimeHHMM(hour, minute)}\` (Asia/Taipei)。\n` +
        `如果想修改接收時間，隨時可以使用 \`/gemini訂閱 私訊訂閱\` 自訂喔！`,
      ephemeral: true,
    });
    return true;
  }

  if (interaction.customId === GEMINI_BUTTON_IDS.UNSUBSCRIBE_DM) {
    const existing = await getGeminiDmSubscription(interaction.user.id);
    if (!existing || !existing.enabled) {
      await interaction.reply({
        content: '你目前沒有訂閱每日私訊通知喔！',
        ephemeral: true,
      });
      return true;
    }

    await upsertGeminiDmSubscription(
      interaction.user.id,
      existing.notify_hour,
      existing.notify_minute,
      false
    );

    await interaction.reply({
      content: '🔕 已取消你的每日 Gemini 額度私訊通知。',
      ephemeral: true,
    });
    return true;
  }

  return false;
}

export async function handleGeminiQueryCommand(
  interaction: ChatInputCommandInteraction
): Promise<void> {
  const isPublic = interaction.options.getBoolean('公開') ?? false;
  await interaction.deferReply({ ephemeral: !isPublic });

  try {
    const report = await fetchGeminiUsageReport();
    const attachment = buildGeminiUsageAttachment(report);
    const row = buildSubscribeActionRow();
    await interaction.editReply({ files: [attachment], components: [row] });
  } catch (err: any) {
    await interaction.editReply({
      content: `查詢 Gemini 額度時發生錯誤：${err?.message || String(err)}`,
    });
  }
}

export default {
  handleGeminiConfigCommand,
  handleGeminiSubscribeCommand,
  handleGeminiQueryCommand,
  handleGeminiButtonInteraction,
};
