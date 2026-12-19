// Require the necessary discord.js classes
import { Client, Events, GatewayIntentBits, EmbedBuilder, TextChannel } from 'discord.js';
import { ColorConst, DevTestChoice } from './scripts/constants/constants';
import commandRegist from './scripts/commandRegist';
import EventHandlersInit from './scripts/event/eventHandler';
import { initDatabase, initServerDbSetup } from './scripts/database';
import { sparkleAprilFools2025 } from './scripts/specials';
import { autoBanSpammer } from './scripts/automod';
import { restoreMissionCollectors } from './scripts/event/eventBuilder';
import { greetingsReward } from './scripts/greetings';
import { handleLLMReply } from './scripts/llmReply';
import { handleGeminiButtonInteraction } from './scripts/commands/gemini';

// 啟動與初始化資料庫
initDatabase();

// Create a new client instance
const client = new Client({ intents: [
	GatewayIntentBits.Guilds, 
	GatewayIntentBits.MessageContent,
	GatewayIntentBits.GuildMessages, 
	GatewayIntentBits.DirectMessages]
});

client.once(Events.ClientReady, async (readyClient) => {
	console.log(`${readyClient.user.tag}成功登入，花火已準備就緒！`);
	const channelNoti = readyClient.channels.cache.get(process.env.AnnouncementChannel!) as TextChannel;
	const channelCommand = readyClient.channels.cache.get(process.env.CommandChannel!) as TextChannel;

	var embed = new EmbedBuilder()
		.setColor(ColorConst.EMBED_ANNOUN_COLOR)
		.setTitle("重啟成功通知")
		.setDescription("我回來了！另外，所有指令將會在現在重新被執行。當前是在" + process.env.NODE_ENV);
	if (process.env.NODE_ENV !== DevTestChoice.DEVELOPMENT || (!DevTestChoice.isDisableOnlineEmbed && process.env.NODE_ENV === DevTestChoice.DEVELOPMENT)) {
		channelNoti.send({ embeds: [embed] });
	}

	try {
    console.log('開始刷新應用程式 (/) 指令。');
		await commandRegist(readyClient);
    console.log('成功重新載入應用程式 (/) 指令。');
  } catch (error) {
    console.error(error);
  }

	// 恢復離線期間發送但仍在可恢復時限內的任務 collectors（最多 24 小時）
	try {
		await restoreMissionCollectors(readyClient, 24);
		console.log('已嘗試恢復最近任務 collectors');
	} catch (e) {
		console.error('恢復 collectors 發生錯誤', e);
	}

	EventHandlersInit(readyClient);

	//generateDailyMissions(readyClient, 1)
	//sparkleAprilFools2025(channelCommand);
});

client.on(Events.InteractionCreate, async interaction => {
	if (interaction.isButton()) {
		try {
			await handleGeminiButtonInteraction(interaction);
		} catch (error) {
			console.error('處理按鈕互動發生錯誤:', error);
			if (!interaction.replied && !interaction.deferred) {
				await interaction.reply({ content: '處理按鈕互動時發生錯誤，請稍後再試。', ephemeral: true });
			}
		}
		return;
	}

	if (!interaction.isChatInputCommand()) return;
	const command = (interaction.client as any).commands.get(interaction.commandName);

	if (!command) {
		console.error(`No command matching ${interaction.commandName} was found.`);
		return;
	}

	try {
		await command.execute(interaction);
	} catch (error) {
		if (interaction.replied || interaction.deferred) {
			await interaction.followUp({ content: 'There was an error while executing this command!', ephemeral: true });
		} else {
			await interaction.reply({ content: 'There was an error while executing this command!', ephemeral: true });
		}
	}
});

client.on(Events.MessageCreate, async (message) => {
	//Auto Ban Spammer
	await autoBanSpammer(client, message, process.env.SpammerChannel!, process.env.AutoModChannel!);

	//Greetings Reward
	await greetingsReward(client, message, process.env.GeneralChannels as unknown as string[]);
	
	// LLM 回覆 (@機器人 或 回覆機器的訊息)
	await handleLLMReply(client, message);
});

// Log in to Discord with your client's token
client.login(process.env.TOKEN_KEY);

