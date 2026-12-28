import { createCommandGuard, findCommands } from './guardrails';
import { DEFAULT_BANNED_COMMANDS, resolveSettings } from './settings';

describe('resolveSettings', () => {
  it('enforces the defaults for a data source that was saved without changes', () => {
    const settings = resolveSettings({});
    expect(settings.safeMode).toBe(true);
    expect(settings.maxRangeSeconds).toBe(86400);
    expect(settings.bannedCommands).toBe(DEFAULT_BANNED_COMMANDS);
  });

  it('keeps a list saved by an older version without the override switch', () => {
    expect(resolveSettings({ bannedCommands: 'dbxquery' }).bannedCommands).toBe('dbxquery');
  });

  it('allows an empty list only if the override is on', () => {
    expect(resolveSettings({ bannedCommands: '' }).bannedCommands).toBe(DEFAULT_BANNED_COMMANDS);
    expect(resolveSettings({ bannedCommands: '', overrideBannedCommands: true }).bannedCommands).toBe('');
  });

  it('limits values that would break polling and paging', () => {
    expect(resolveSettings({ pageSize: 0, pollIntervalMs: 0, maxPolls: 0 })).toMatchObject({
      pageSize: 1,
      pollIntervalMs: 100,
      maxPolls: 1,
    });
    expect(resolveSettings({ pageSize: 99999 }).pageSize).toBe(5000);
  });
});

describe('command guard', () => {
  const guard = createCommandGuard(DEFAULT_BANNED_COMMANDS);

  it.each([
    'search index=main | delete',
    'search index=main |DELETE',
    '| rest /services/server/info',
    '|rest /services/server/info',
    'search index=main [ | rest /services/data/indexes | table title ]',
    'search index=main [rest /services/data/indexes]',
    'search index=main | ```comment``` outputlookup x.csv',
    '| makeresults | map search="search index=main | delete"',
    '| makeresults | map search="| makeresults | map search=\\"search x | delete\\""',
    '| makeresults | map [ search index=main ]',
    // An unpaired quote must not hide the rest of the search
    'search index=main " | delete',
  ])('blocks %s', (spl) => {
    expect(guard(spl)).not.toBeNull();
  });

  it.each([
    'search index=main "the rest of the script"',
    'search index=main delete',
    'search index=main action=delete | stats count by script',
    'search index=main | eval a="x | delete"',
    'search index=main ```| delete``` | head 1',
    '| makeresults | map search="search index=main | head 1"',
    'search index=main | rex "(?<rest>.*)"',
  ])('allows %s', (spl) => {
    expect(guard(spl)).toBeNull();
  });

  it('matches regular expressions against the whole search', () => {
    const custom = createCommandGuard('index\\s*=\\s*secret');
    expect(custom('search index = secret')).not.toBeNull();
    expect(custom('search index=main')).toBeNull();
  });

  it('blocks everything if a rule is invalid', () => {
    expect(createCommandGuard('delete\n(')('search index=main')).toContain('invalid regular expression');
  });

  it('finds commands of all pipeline stages', () => {
    expect([...findCommands('search a [search b | fields c] | stats count')]).toEqual(['search', 'fields', 'stats']);
  });
});
