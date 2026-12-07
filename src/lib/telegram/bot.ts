import { Bot, type Context } from 'grammy';
import type { User } from 'grammy/types';
import { parseActivateCommand } from './parser';
import { activateRegistration } from '@/services/registration';
import { db } from '@/lib/database';
import { extractPtiMedia } from './pti-media';
import { createProcessingSubmission, findExistingSubmission, markSubmissionFailed, markSubmissionForwarded } from '@/services/pti-submissions';
import { telegramMessageLink } from '@/lib/telegram/message-link';
import { clearReminderMedia, getReminderSettings, saveReminderSettings } from '@/services/reminder-settings';
import { logAudit } from '@/services/audit';
import { ptiTimeZone } from '@/lib/date-ranges';
import { parseQuickCommand, splitByMentions } from './quick-commands';
import { findQuickCommandForChat } from '@/services/quick-commands';
export function createBot(token: string) {
  const bot = new Bot(token);
  const pendingAnnouncements = new Map<string, number>();
  bot.use(async (ctx, next) => {
    const chat = ctx.chat;
    const sender = ctx.from;
    const message = ctx.message;
    if (!chat || chat.type !== 'private' || !sender || !message) return next();
    const pendingKey = `${chat.id}:${sender.id}`;
    const startedAt = pendingAnnouncements.get(pendingKey);
    if (startedAt === undefined) return next();
    if (Date.now() - startedAt > 10 * 60 * 1000) {
      pendingAnnouncements.delete(pendingKey);
      await ctx.reply('That announcement prompt expired. Send /announce to start again.');
      return;
    }
    const text = 'text' in message ? message.text : undefined;
    if (text && /^\/announce(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(text)) {
      await ctx.reply('You already have an announcement prompt open. Send its content or use /cancelannounce.');
      return;
    }
    if (text && /^\/cancelannounce(?:@[A-Za-z0-9_]+)?(?:\s|$)/i.test(text)) {
      pendingAnnouncements.delete(pendingKey);
      await ctx.reply('Announcement cancelled.');
      return;
    }
    if (!isConfiguredTelegramAdmin(sender)) {
      pendingAnnouncements.delete(pendingKey);
      await ctx.reply('❌ You are not authorized to send fleet announcements.');
      return;
    }
    pendingAnnouncements.delete(pendingKey);
    let rows: Array<{chat_id:string}>;
    try {
      const result = await db.query(`select distinct r.telegram_chat_id::text as chat_id
        from unit_registrations r join units u on u.id=r.unit_id
        where r.is_active=true and u.registration_status='registered'
          and lower(r.telegram_chat_title) !~ '(inactive|hometime|terminated)'
        order by chat_id`);
      rows = result.rows as Array<{chat_id:string}>;
    } catch (error) {
      console.error('Could not load active driver groups for fleet announcement:', error instanceof Error ? error.message : 'Database query failed');
      await ctx.reply('❌ I could not load the active driver groups, so the announcement was not sent. Please try again.');
      return;
    }
    const targets = rows;
    if (!targets.length) {
      await ctx.reply('There are no active registered driver groups to announce to.');
      return;
    }
    await ctx.reply(`Sending your announcement to ${targets.length} active driver groups…`);
    let sent = 0;
    let failed = 0;
    for (const target of targets) {
      try {
        await ctx.api.copyMessage(target.chat_id, chat.id, message.message_id);
        sent += 1;
      } catch (error) {
        failed += 1;
        console.warn('Fleet announcement delivery failed:', { chatId: target.chat_id, error: error instanceof Error ? error.message : 'Telegram delivery failed' });
      }
      await new Promise(resolve => setTimeout(resolve, 45));
    }
    await logAudit({
      actor:{type:'TELEGRAM_USER',id:String(sender.id),displayName:sender.username ? `@${sender.username}` : sender.first_name},
      action:'FLEET_ANNOUNCEMENT_SENT',entityType:'ANNOUNCEMENT',description:`Fleet announcement sent to ${sent} of ${targets.length} active driver groups`,
      metadata:{targetCount:targets.length,sentCount:sent,failedCount:failed},
    }).catch(error => console.error('Could not audit fleet announcement:', error instanceof Error ? error.message : 'Audit write failed'));
    await ctx.reply(`✅ Announcement delivered to ${sent} of ${targets.length} active driver groups.${failed ? ` ${failed} group${failed===1?'':'s'} could not be reached.` : ''}`);
  });
  bot.command('announce', async ctx => {
    if (!await requireReminderAdmin(ctx)) return;
    if (!ctx.chat || !ctx.from) return;
    pendingAnnouncements.set(`${ctx.chat.id}:${ctx.from.id}`, Date.now());
    await ctx.reply('Forward or send the announcement you want delivered to all active driver groups. Use /cancelannounce to cancel.');
  });
  bot.command('adminhelp', async ctx => {
    if (!await requireReminderAdmin(ctx)) return;
    await ctx.reply(`Admin commands

/announce — send a custom announcement to all active registered driver groups.
Use /cancelannounce to cancel after the bot prompts you.

Reminder configuration commands

/setreminder MESSAGE — update the reminder text and keep the current attachment.

To attach a photo or video: send it here with the reminder template as its caption, then reply to it with /setreminder.

/reminderconfig — show the current template and attachment.
/clearremindermedia — remove the current photo/video.

Placeholders:
@driver — driver mention
@lastNotified — previous notification day
@lastPTI — last PTI submission day
@unit — unit number
@company — company name`);
  });
  bot.command('setreminder', async ctx => {
    if (!await requireReminderAdmin(ctx)) return;
    const replied = ctx.message?.reply_to_message;
    const media = extractPtiMedia(replied) ?? extractPtiMedia(ctx.message);
    const suppliedTemplate = messageContent(replied) || String(ctx.match ?? '').trim();
    const current = await getReminderSettings();
    const template = suppliedTemplate || (media ? current.message_template : '');
    if (!template) return void await ctx.reply('Send /setreminder followed by the message, or reply with /setreminder to a photo/video whose caption contains the message template. Use /adminhelp for examples.');
    try {
      await saveReminderSettings({ template, media: media ?? undefined, updatedBy: `@${ctx.from?.username}` });
      await ctx.reply(`✅ Reminder configuration saved.\n\nAttachment: ${media?.type ?? current.media_type ?? 'none'}\n\nUse /reminderconfig to review it.`);
    } catch (error) {
      await ctx.reply(`❌ ${error instanceof Error ? error.message : 'Unable to save the reminder configuration.'}`);
    }
  });
  bot.command('reminderconfig', async ctx => {
    if (!await requireReminderAdmin(ctx)) return;
    const settings = await getReminderSettings();
    await ctx.reply(`Current reminder template\n\n${settings.message_template}\n\nAttachment: ${settings.media_type ?? 'none'}\nLast updated by: ${settings.updated_by}`);
    if (settings.media_type === 'photo' && settings.telegram_file_id) await ctx.api.sendPhoto(ctx.chat.id, settings.telegram_file_id, { caption: 'Current reminder attachment' });
    if (settings.media_type === 'video' && settings.telegram_file_id) await ctx.api.sendVideo(ctx.chat.id, settings.telegram_file_id, { caption: 'Current reminder attachment' });
  });
  bot.command('clearremindermedia', async ctx => {
    if (!await requireReminderAdmin(ctx)) return;
    await clearReminderMedia(`@${ctx.from?.username}`);
    await ctx.reply('✅ Reminder attachment removed. The message template was kept.');
  });
  bot.command('activate', async ctx => {
    const chat = ctx.chat;
    if (!chat || (chat.type !== 'group' && chat.type !== 'supergroup')) return void await ctx.reply('❌ Unit activation must be performed inside the truck\'s Telegram group.');

    const message = ctx.message;
    const text = message?.text ?? '';
    const parsed = parseActivateCommand(text);
    const code = parsed?.code ?? text.trim().match(/^\/activate(?:@[A-Za-z0-9_]+)?\s+(\d{6})(?:\s+.+)?$/i)?.[1];
    if (!code) return void await ctx.reply('❌ Driver is missing.\n\nUsage:\n/activate 482731 @driverusername');

    const expectedUsername = parsed?.username.toLowerCase();
    let driver: User | undefined;
    let membershipProvenByMessage = false;
    if (ctx.from && expectedUsername && ctx.from.username?.toLowerCase() === expectedUsername) { driver = ctx.from; membershipProvenByMessage = true; }

    const repliedUser = message?.reply_to_message?.from;
    if (!driver && repliedUser) { driver = repliedUser; membershipProvenByMessage = true; }

    const textMention = message?.entities?.find(entity => entity.type === 'text_mention');
    if (!driver && textMention?.type === 'text_mention') driver = textMention.user;

    const fallbackUsername = parsed?.username;
    if (!driver && !fallbackUsername) {
      console.warn('Reply did not include a user identity', {
        messageId: message?.message_id,
        hasReply: Boolean(message?.reply_to_message),
        hasReplySenderChat: Boolean(message?.reply_to_message?.sender_chat),
      });
      return void await ctx.reply('❌ Telegram hid the replied message\'s user identity from the bot. Registration was not created.\n\nDisable Group Privacy for this bot in BotFather, then reply to a new message from the driver and try again.');
    }

    try {
      if (driver && !membershipProvenByMessage) {
        const member = await ctx.api.getChatMember(chat.id, driver.id);
        if (member.status === 'left' || member.status === 'kicked') throw new Error('The selected driver is not currently a member of this group.');
      }
      const username = driver?.username ?? fallbackUsername;
      const driverName = driver ? [driver.first_name, driver.last_name].filter(Boolean).join(' ') : `@${username}`;
      const result = await activateRegistration({ code, chatId: String(chat.id), chatTitle: chat.title ?? 'Untitled group', chatType: chat.type, driver: { id: driver ? String(driver.id) : null, username, firstName: driver?.first_name, lastName: driver?.last_name }, performedBy: String(ctx.from?.id ?? 'telegram') });
      await ctx.reply(`✅ Registration successful\n\nUnit: ${result.unit_number}\nDriver: ${driverName}\nTelegram Group: ${chat.title}\n\nThis group is now authorized for unit ${result.unit_number}.`);
    } catch (error) {
      console.error('Activation failed:', error instanceof Error ? error.message : error);
      await ctx.reply(`❌ ${error instanceof Error ? error.message : 'Registration failed.'}`);
    }
  });
  bot.command('pti', async ctx => {
    const chat = ctx.chat;
    if (!chat || (chat.type !== 'group' && chat.type !== 'supergroup')) return void await ctx.reply('❌ PTI submissions must be sent from a registered unit group.');
    const archiveChatId = process.env.PTI_ARCHIVE_CHAT_ID;
    if (!archiveChatId || !/^-?\d+$/.test(archiveChatId)) return void await ctx.reply('❌ The PTI archive group is not configured. Add PTI_ARCHIVE_CHAT_ID to the bot environment.');

    const sourceMessage = ctx.message?.reply_to_message;
    const media = extractPtiMedia(sourceMessage);
    if (!sourceMessage || !media) return void await ctx.reply('❌ Reply directly to a photo, GIF, image/video file, or video with /pti.');

    const { rows } = await db.query(`select r.id as registration_id, r.driver_username, r.driver_first_name, r.driver_last_name, u.id as unit_id, u.unit_number, u.company
      from unit_registrations r join units u on u.id=r.unit_id
      where r.telegram_chat_id=$1 and r.is_active=true`, [String(chat.id)]);
    const registration = rows[0] as { registration_id: string; unit_id: string; unit_number: string; company: string; driver_username:string|null; driver_first_name:string|null; driver_last_name:string|null } | undefined;
    if (!registration) return void await ctx.reply('❌ This Telegram group is not registered to a unit.');

    const existing = await findExistingSubmission(String(chat.id), sourceMessage.message_id);
    if (existing && existing.status !== 'failed') return void await ctx.reply('ℹ️ This photo or video has already been submitted for PTI review.');

    let submissionId: string | undefined;
    try {
      const sourceMessageLink = telegramMessageLink(chat.id, sourceMessage.message_id, chat.username) ?? 'N/A';
      const created = await createProcessingSubmission({ unitId: registration.unit_id, registrationId: registration.registration_id, sourceChatId: String(chat.id), sourceChatTitle: chat.title ?? 'Untitled group', sourceMessageId: sourceMessage.message_id, sourceMessageLink, submittedByUserId: ctx.from ? String(ctx.from.id) : undefined, submittedByUsername: ctx.from?.username, mediaType: media.type, fileId: media.fileId, archiveChatId });
      submissionId = created.id;
      // Copy the original message instead of re-sending a typed file. Telegram
      // then preserves GIFs, PNG/JPG files sent as documents, and all supported
      // video formats exactly as the driver supplied them.
      const archived = await ctx.api.copyMessage(archiveChatId, chat.id, sourceMessage.message_id);
      await markSubmissionForwarded(submissionId, archived.message_id);
      const driverName = [registration.driver_first_name, registration.driver_last_name].filter(Boolean).join(' ') || (registration.driver_username ? `@${registration.driver_username}` : 'Not available');
      await ctx.api.sendMessage(archiveChatId, `PTI submission\nPTI ID: ${created.reference}\nDate & time: ${formatTelegramDate(sourceMessage.date)}\nUnit: ${registration.unit_number}\nCompany: ${registration.company}\nDriver: ${driverName}\nSource group: ${chat.title ?? 'Untitled group'}\nMessage Link: ${sourceMessageLink}`, { reply_parameters: { message_id: archived.message_id } });
      await ctx.reply(`✅ PTI submitted for review\n\nPTI ID: ${created.reference}\nUnit: ${registration.unit_number}\nMedia: ${media.type === 'video' ? 'Video' : 'Image'}\nStatus: Pending review`);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to forward PTI media.';
      if (submissionId) await markSubmissionFailed(submissionId, message);
      console.error('PTI submission failed:', message);
      await ctx.reply(`❌ PTI submission failed. ${message}`);
    }
  });
  const replyWithChatId = async (ctx: Context) => {
    if (!ctx.chat || (ctx.chat.type !== 'group' && ctx.chat.type !== 'supergroup')) return void await ctx.reply('Use /chatid inside the Telegram group you want to configure.');
    console.info('Telegram group identified:', { chatId: String(ctx.chat.id), title: ctx.chat.title, type: ctx.chat.type });
    await ctx.reply(`Telegram chat ID: ${ctx.chat.id}`);
  };
  bot.command(['chatid', 'groupid'], replyWithChatId);
  bot.hears(/^group?id$/i, async ctx => {
    if (!ctx.chat || (ctx.chat.type !== 'group' && ctx.chat.type !== 'supergroup')) return void await ctx.reply('Send grouID inside the Telegram group you want to configure.');
    console.info('Telegram group identified:', { chatId: String(ctx.chat.id), title: ctx.chat.title, type: ctx.chat.type });
    await ctx.reply(`Telegram chat ID: ${ctx.chat.id}`);
  });
  bot.command('status', async ctx => { if (!ctx.chat) return void await ctx.reply('This command must be used in a Telegram group.'); const { rows } = await db.query('select u.unit_number, r.driver_first_name, r.driver_last_name from unit_registrations r join units u on u.id=r.unit_id where r.telegram_chat_id=$1 and r.is_active=true', [String(ctx.chat.id)]); const registration=rows[0] as {unit_number:string;driver_first_name:string|null;driver_last_name:string|null}|undefined; await ctx.reply(registration ? `✅ This group is registered.\n\nUnit: ${registration.unit_number}\nDriver: ${[registration.driver_first_name,registration.driver_last_name].filter(Boolean).join(' ')}` : 'This Telegram group is not currently registered to a unit.'); });
  bot.on('message:new_chat_title', async ctx => {
    const {rows}=await db.query('update unit_registrations set telegram_chat_title=$2 where telegram_chat_id=$1 and is_active=true returning unit_id,driver_id', [String(ctx.chat.id), ctx.message.new_chat_title]);
    if(rows[0])await logAudit({actor:{type:'TELEGRAM_USER',id:String(ctx.from.id),displayName:ctx.from.username||ctx.from.first_name},action:'UNIT_UPDATED',entityType:'UNIT',entityId:rows[0].unit_id,unitId:rows[0].unit_id,driverId:rows[0].driver_id,description:`Telegram group renamed to ${ctx.message.new_chat_title}`});
    console.info('Registered Telegram group title updated:', { chatId: String(ctx.chat.id), title: ctx.message.new_chat_title });
  });
  // Custom commands from the Settings page (for example /fleet to tag a whole
  // team). Registered after the built-in commands, so those always win.
  bot.on('message:text', async (ctx, next) => {
    if (ctx.chat.type !== 'group' && ctx.chat.type !== 'supergroup') return next();
    const command = parseQuickCommand(ctx.message.text, ctx.me.username);
    if (!command) return next();
    const configured = await findQuickCommandForChat(String(ctx.chat.id), command);
    if (!configured) return next();
    const threadId = ctx.message.is_topic_message ? ctx.message.message_thread_id : undefined;
    for (const part of splitByMentions(configured.response_text)) {
      await ctx.api.sendMessage(ctx.chat.id, part, { message_thread_id: threadId, link_preview_options: { is_disabled: true } });
    }
  });
  bot.catch(error => console.error('Telegram bot error:', error.error));
  return bot;
}

async function requireReminderAdmin(ctx: Context) {
  if (ctx.chat?.type !== 'private') {
    await ctx.reply('Reminder settings can only be changed in a private chat with the bot.');
    return false;
  }
  if (!process.env.TELEGRAM_ADMIN_USERNAME?.trim()) {
    await ctx.reply('TELEGRAM_ADMIN_USERNAME is not configured for this bot.');
    return false;
  }
  if (!isConfiguredTelegramAdmin(ctx.from)) {
    await ctx.reply('❌ You are not authorized to use this admin command.');
    return false;
  }
  return true;
}

function isConfiguredTelegramAdmin(user: User | undefined) {
  // Accepts one username or a comma/space-separated list, e.g. "@alice, @bob".
  const configured = (process.env.TELEGRAM_ADMIN_USERNAME ?? '')
    .split(/[\s,]+/)
    .map((name) => name.trim().replace(/^@/, '').toLowerCase())
    .filter(Boolean);
  const username = user?.username?.toLowerCase();
  return Boolean(username && configured.includes(username));
}

function messageContent(message: { text?: string; caption?: string } | undefined) {
  return (message?.caption ?? message?.text ?? '').trim();
}

function formatTelegramDate(unixSeconds: number) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: ptiTimeZone(), month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  }).format(new Date(unixSeconds * 1000));
}
