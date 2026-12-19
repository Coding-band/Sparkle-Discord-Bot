import {
  ChannelType,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from 'discord.js';

const geminiConfigCommand = {
  data: new SlashCommandBuilder()
    .setName('gemini通知設定')
    .setDescription('設定伺服器每日 Gemini 額度通知頻道與時間（僅限管理員）')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .setDMPermission(false)
    .addSubcommand((sub) =>
      sub
        .setName('伺服器設定')
        .setDescription('設定或更新此伺服器的每日通知頻道與時間')
        .addChannelOption((opt) =>
          opt
            .setName('頻道')
            .setDescription('要發送每日通知的文字頻道（預設為當前頻道）')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(false)
        )
        .addIntegerOption((opt) =>
          opt
            .setName('小時')
            .setDescription('每日發送時間（小時 0-23，預設 9，時區 Asia/Taipei）')
            .setMinValue(0)
            .setMaxValue(23)
            .setRequired(false)
        )
        .addIntegerOption((opt) =>
          opt
            .setName('分鐘')
            .setDescription('每日發送時間（分鐘 0-59，預設 0）')
            .setMinValue(0)
            .setMaxValue(59)
            .setRequired(false)
        )
        .addBooleanOption((opt) =>
          opt
            .setName('啟用')
            .setDescription('是否啟用每日通知（預設 true）')
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('查看設定').setDescription('查看此伺服器目前的 Gemini 每日通知設定')
    )
    .addSubcommand((sub) =>
      sub
        .setName('立即測試')
        .setDescription('立即發送一次 Gemini 額度通知（附帶私訊訂閱按鈕）')
        .addChannelOption((opt) =>
          opt
            .setName('頻道')
            .setDescription('測試發送的頻道（預設為已設定的通知頻道或當前頻道）')
            .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
            .setRequired(false)
        )
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const mod = await import('./index');
    const { handleGeminiConfigCommand } = (mod && (mod.default ?? mod)) || mod;
    await handleGeminiConfigCommand(interaction);
  },
};

const geminiSubscribeCommand = {
  data: new SlashCommandBuilder()
    .setName('gemini訂閱')
    .setDescription('訂閱或管理每日 Gemini 額度與 Token 個人私訊通知')
    .addSubcommand((sub) =>
      sub
        .setName('私訊訂閱')
        .setDescription('開啟每日 Gemini 額度私訊 (DM) 通知，可自訂發送時間')
        .addIntegerOption((opt) =>
          opt
            .setName('小時')
            .setDescription('每日私訊發送時間（小時 0-23，預設 9，時區 Asia/Taipei）')
            .setMinValue(0)
            .setMaxValue(23)
            .setRequired(false)
        )
        .addIntegerOption((opt) =>
          opt
            .setName('分鐘')
            .setDescription('每日私訊發送時間（分鐘 0-59，預設 0）')
            .setMinValue(0)
            .setMaxValue(59)
            .setRequired(false)
        )
    )
    .addSubcommand((sub) =>
      sub.setName('取消訂閱').setDescription('取消每日 Gemini 額度私訊通知')
    )
    .addSubcommand((sub) =>
      sub.setName('訂閱狀態').setDescription('查看自己目前的 Gemini 每日私訊訂閱狀態')
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const mod = await import('./index');
    const { handleGeminiSubscribeCommand } = (mod && (mod.default ?? mod)) || mod;
    await handleGeminiSubscribeCommand(interaction);
  },
};

const geminiQueryCommand = {
  data: new SlashCommandBuilder()
    .setName('gemini查詢')
    .setDescription('即時查詢目前 Gemini 使用額度、模型比例與 Token 消耗')
    .addBooleanOption((opt) =>
      opt
        .setName('公開')
        .setDescription('是否公開顯示在頻道中（預設為僅自己可見）')
        .setRequired(false)
    ),

  async execute(interaction: ChatInputCommandInteraction) {
    const mod = await import('./index');
    const { handleGeminiQueryCommand } = (mod && (mod.default ?? mod)) || mod;
    await handleGeminiQueryCommand(interaction);
  },
};

export default [geminiConfigCommand, geminiSubscribeCommand, geminiQueryCommand];
