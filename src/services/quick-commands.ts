import { db } from '@/lib/database';
import { logAudit } from '@/services/audit';
import { maxQuickCommandTextLength, normalizeQuickCommand } from '@/lib/telegram/quick-commands';

export type QuickCommand = { id: string; company_name: string; command: string; response_text: string; updated_by: string; updated_at: string | Date };

const columns = 'id, company_name, command, response_text, updated_by, updated_at';
type Actor = { id: string; displayName: string };

function cleanText(input: string) {
  const text = input.trim();
  if (!text) throw new Error('Enter the text the bot should send.');
  if (text.length > maxQuickCommandTextLength) throw new Error(`The text can be at most ${maxQuickCommandTextLength} characters.`);
  return text;
}

function duplicateError(error: unknown, command: string) {
  return (error as { code?: string })?.code === '23505' ? new Error(`/${command} already exists for this company.`) : error;
}

export async function listQuickCommands(company: string) {
  const { rows } = await db.query<QuickCommand>(`select ${columns} from telegram_quick_commands where company_name=$1 order by command`, [company]);
  return rows;
}

export async function getQuickCommand(id: string) {
  const { rows } = await db.query<QuickCommand>(`select ${columns} from telegram_quick_commands where id=$1`, [id]);
  return rows[0];
}

export async function createQuickCommand(input: { company: string; command: string; text: string }, actor: Actor) {
  const command = normalizeQuickCommand(input.command);
  const text = cleanText(input.text);
  try {
    const { rows } = await db.query<QuickCommand>(`insert into telegram_quick_commands(company_name, command, response_text, updated_by)
      values($1,$2,$3,$4) returning ${columns}`, [input.company, command, text, actor.displayName]);
    await logAudit({ actor: { type: 'WEB_USER', ...actor }, action: 'QUICK_COMMAND_CREATED', entityType: 'SETTINGS', entityId: rows[0].id, description: `Group command /${command} added for ${input.company}`, metadata: { company: input.company, command } });
    return rows[0];
  } catch (error) { throw duplicateError(error, command); }
}

export async function updateQuickCommand(id: string, input: { command: string; text: string }, actor: Actor) {
  const command = normalizeQuickCommand(input.command);
  const text = cleanText(input.text);
  try {
    const { rows } = await db.query<QuickCommand>(`update telegram_quick_commands set command=$2, response_text=$3, updated_by=$4
      where id=$1 returning ${columns}`, [id, command, text, actor.displayName]);
    if (!rows[0]) throw new Error('That command no longer exists.');
    await logAudit({ actor: { type: 'WEB_USER', ...actor }, action: 'QUICK_COMMAND_UPDATED', entityType: 'SETTINGS', entityId: id, description: `Group command /${command} updated for ${rows[0].company_name}`, metadata: { company: rows[0].company_name, command } });
    return rows[0];
  } catch (error) { throw duplicateError(error, command); }
}

export async function deleteQuickCommand(id: string, actor: Actor) {
  const { rows } = await db.query<QuickCommand>(`delete from telegram_quick_commands where id=$1 returning ${columns}`, [id]);
  if (rows[0]) await logAudit({ actor: { type: 'WEB_USER', ...actor }, action: 'QUICK_COMMAND_DELETED', entityType: 'SETTINGS', entityId: id, description: `Group command /${rows[0].command} deleted for ${rows[0].company_name}`, metadata: { company: rows[0].company_name, command: rows[0].command } });
}

/**
 * Finds the text for a command typed in a Telegram group. A group registered
 * to a unit uses its own company's command first; any other group (for example
 * an office group) uses whichever active company defines the command.
 */
export async function findQuickCommandForChat(chatId: string, command: string) {
  const { rows } = await db.query<{ response_text: string; company_name: string }>(`
    select q.response_text, q.company_name
      from telegram_quick_commands q join companies c on c.name=q.company_name and c.is_active
     where q.command=$2
     order by (q.company_name in (select u.company from unit_registrations r join units u on u.id=r.unit_id
                                   where r.telegram_chat_id=$1 and r.is_active)) desc, lower(q.company_name)
     limit 1`, [chatId, command]);
  return rows[0];
}
