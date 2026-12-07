// Pure helpers for custom group commands (see services/quick-commands.ts).

/** Commands the bot already handles itself; they cannot be redefined. */
export const reservedQuickCommands = [
  'activate', 'pti', 'status', 'chatid', 'groupid', 'announce', 'cancelannounce',
  'adminhelp', 'setreminder', 'reminderconfig', 'clearremindermedia', 'start', 'help',
];

export const maxQuickCommandTextLength = 2000;

/** Telegram is reported to notify only the first few mentions in one message. */
export const mentionsPerMessage = 5;

/**
 * Turns what an admin typed ("/Fleet", "fleet", " /fleet ") into the stored
 * form ("fleet"). Throws a readable error when it is not a usable command.
 */
export function normalizeQuickCommand(input: string) {
  const command = input.trim().replace(/^\/+/, '').toLowerCase();
  if (!command) throw new Error('Enter a command, for example /fleet.');
  if (!/^[a-z0-9_]{1,32}$/.test(command)) throw new Error('A command can only contain letters, numbers and underscores (up to 32 characters), for example /fleet.');
  if (reservedQuickCommands.includes(command)) throw new Error(`/${command} is already used by the bot. Choose a different command.`);
  return command;
}

/**
 * Reads the command from a group message such as "/fleet" or
 * "/fleet@MyBot please check". Returns null when the message is not a command
 * or is addressed to a different bot.
 */
export function parseQuickCommand(text: string, botUsername?: string) {
  const match = text.trim().match(/^\/([A-Za-z0-9_]{1,32})(?:@([A-Za-z0-9_]+))?(?:\s|$)/);
  if (!match) return null;
  if (match[2] && botUsername && match[2].toLowerCase() !== botUsername.toLowerCase()) return null;
  return match[1].toLowerCase();
}

/**
 * Splits a saved text into several messages so that no message holds more than
 * `limit` @mentions; otherwise Telegram may not notify everyone in a long list.
 */
export function splitByMentions(text: string, limit = mentionsPerMessage) {
  const starts = [...text.matchAll(/(?<![A-Za-z0-9_@])@[A-Za-z0-9_]{4,32}/g)].map(match => match.index);
  const cuts = starts.filter((_, index) => index > 0 && index % limit === 0);
  const parts: string[] = [];
  let from = 0;
  for (const cut of [...cuts, text.length]) {
    const part = text.slice(from, cut).trim().replace(/[,;]+$/, '').trim();
    if (part) parts.push(part);
    from = cut;
  }
  return parts;
}
