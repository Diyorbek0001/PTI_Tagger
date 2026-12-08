import 'dotenv/config';
import { createBot } from '../src/lib/telegram/bot';
import { runAutomaticPtiReminders } from '../src/services/pti-notifications';

const token = process.env.TELEGRAM_BOT_TOKEN;
if (!token) throw new Error('TELEGRAM_BOT_TOKEN is required');

const bot = createBot(token);
// Telegram occasionally drops a connection (ECONNRESET). Retry instead of
// letting one failed request at startup take the whole service down.
async function connect(attempt = 1): Promise<Awaited<ReturnType<typeof bot.api.getMe>>> {
  try {
    return await bot.api.getMe();
  } catch (error) {
    const unauthorized = (error as { error_code?: number })?.error_code === 401;
    if (unauthorized || attempt >= 10) throw error;
    const delay = Math.min(30_000, 2_000 * attempt);
    console.warn(`Could not reach Telegram (attempt ${attempt} of 10): ${error instanceof Error ? error.message : 'request failed'}. Retrying in ${delay / 1000}s.`);
    await new Promise(resolve => setTimeout(resolve, delay));
    return connect(attempt + 1);
  }
}

connect().then(me => {
  console.info(`Telegram bot connected successfully. Bot: @${me.username}. Environment: ${process.env.NODE_ENV ?? 'development'}`);
  let reminderCheckInProgress = false;
  const checkReminders = () => {
    if (reminderCheckInProgress) return;
    reminderCheckInProgress = true;
    void runAutomaticPtiReminders(bot.api)
      .catch(error => {
        console.error('Automatic PTI reminder check failed:', error instanceof Error ? error.message : error);
      })
      .finally(() => {
        reminderCheckInProgress = false;
      });
  };
  setTimeout(checkReminders, 15_000);
  // Check frequently enough to catch the configured minute regardless of
  // when the process started. The database query in runAutomaticPtiReminders
  // prevents duplicate sends within the same reminder window.
  setInterval(checkReminders, 15 * 1000);
  return bot.start();
}).catch(error => {
  // Log only the message: the full error object contains the bot token in its URL.
  console.error('Telegram bot stopped:', error instanceof Error ? error.message : 'unknown error');
  process.exit(1);
});
