import type { SplunkDataSourceOptions } from './types';

export const DEFAULT_BANNED_COMMANDS = [
  'outputlookup',
  'outputcsv',
  'dump',
  'createrss',
  'sendemail',
  'rest',
  'delete',
  'collect',
  // Other names of "collect"
  'stash',
  'summaryindex',
  'sumindex',
  'sendalert',
  'runshellscript',
  'script',
  // Another name of "script"
  'run',
  'mcollect',
  'meventcollect',
  'tscollect',
  'loadjob',
  'map\\s+\\[',
].join('\n');

export interface ResolvedSettings {
  safeMode: boolean;
  /** 0 = no limit */
  maxRangeSeconds: number;
  /** 0 = no limit */
  maxRows: number;
  pageSize: number;
  pollIntervalMs: number;
  maxPolls: number;
  /** 0 = no timeout */
  requestTimeoutMs: number;
  allowDangerousCommands: boolean;
  bannedCommands: string;
}

/**
 * The single source of the default values. The config editor shows them and the data source enforces them, so a data
 * source that was saved without touching a field behaves exactly as its settings page says.
 */
export const DEFAULT_SETTINGS: ResolvedSettings = {
  safeMode: true,
  maxRangeSeconds: 24 * 60 * 60,
  maxRows: 2000,
  pageSize: 2000,
  pollIntervalMs: 1000,
  maxPolls: 30,
  requestTimeoutMs: 30000,
  allowDangerousCommands: false,
  bannedCommands: DEFAULT_BANNED_COMMANDS,
};

const MAX_PAGE_SIZE = 5000;

function numberOr(value: unknown, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  return Math.min(Math.max(n, min), max);
}

/**
 * True if the data source uses its own list of banned commands. A list saved by an older version counts even without
 * the switch, because those versions enforced it.
 */
export function hasCustomBannedCommands(options: SplunkDataSourceOptions): boolean {
  const list = options.bannedCommands?.trim();
  return Boolean(options.overrideBannedCommands) || Boolean(list && list !== DEFAULT_BANNED_COMMANDS);
}

export function resolveSettings(options: SplunkDataSourceOptions = {}): ResolvedSettings {
  const d = DEFAULT_SETTINGS;
  return {
    safeMode: options.safeMode ?? d.safeMode,
    maxRangeSeconds: numberOr(options.maxRangeSeconds, d.maxRangeSeconds, 0),
    maxRows: numberOr(options.maxRows, d.maxRows, 0),
    pageSize: numberOr(options.pageSize, d.pageSize, 1, MAX_PAGE_SIZE),
    pollIntervalMs: numberOr(options.pollIntervalMs, d.pollIntervalMs, 100),
    maxPolls: numberOr(options.maxPolls, d.maxPolls, 1),
    requestTimeoutMs: numberOr(options.requestTimeoutMs, d.requestTimeoutMs, 0),
    allowDangerousCommands: options.allowDangerousCommands ?? d.allowDangerousCommands,
    bannedCommands: hasCustomBannedCommands(options) ? (options.bannedCommands ?? d.bannedCommands) : d.bannedCommands,
  };
}
