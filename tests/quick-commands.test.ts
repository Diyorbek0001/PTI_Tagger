import { describe, expect, it } from 'vitest';
import { normalizeQuickCommand, parseQuickCommand, splitByMentions } from '@/lib/telegram/quick-commands';

describe('quick command helpers', () => {
  it('normalizes what an admin types into the stored command', () => {
    expect(normalizeQuickCommand(' /Fleet ')).toBe('fleet');
    expect(normalizeQuickCommand('safety_team2')).toBe('safety_team2');
  });
  it('rejects empty, malformed and built-in commands', () => {
    expect(() => normalizeQuickCommand('/')).toThrow();
    expect(() => normalizeQuickCommand('/fleet team')).toThrow();
    expect(() => normalizeQuickCommand('/fleet-team')).toThrow();
    expect(() => normalizeQuickCommand('/PTI')).toThrow(/already used/);
  });
  it('reads a command from a group message', () => {
    expect(parseQuickCommand('/fleet')).toBe('fleet');
    expect(parseQuickCommand('/FLEET please look at this', 'PtiBot')).toBe('fleet');
    expect(parseQuickCommand('/fleet@ptibot', 'PtiBot')).toBe('fleet');
  });
  it('ignores non-commands and commands addressed to another bot', () => {
    expect(parseQuickCommand('fleet')).toBeNull();
    expect(parseQuickCommand('see /fleet')).toBeNull();
    expect(parseQuickCommand('/fleet@otherbot', 'PtiBot')).toBeNull();
  });
  it('keeps a short text as a single message', () => {
    expect(splitByMentions('Fleet team: @alice1, @bobby2 and @carol3')).toEqual(['Fleet team: @alice1, @bobby2 and @carol3']);
    expect(splitByMentions('No mentions here')).toEqual(['No mentions here']);
  });
  it('splits long mention lists into messages of five', () => {
    const names = Array.from({ length: 12 }, (_, index) => `@member${index + 1}`);
    const parts = splitByMentions(`Fleet: ${names.join(', ')}`);
    expect(parts).toEqual([
      'Fleet: @member1, @member2, @member3, @member4, @member5',
      '@member6, @member7, @member8, @member9, @member10',
      '@member11, @member12',
    ]);
  });
  it('does not count email addresses as mentions', () => {
    expect(splitByMentions('a@example.com b@example.com c@example.com d@example.com e@example.com f@example.com @alice1')).toHaveLength(1);
  });
});
