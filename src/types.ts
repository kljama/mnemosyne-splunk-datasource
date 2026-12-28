import type { DataSourceJsonData } from '@grafana/data';
import type { DataQuery } from '@grafana/schema';

export interface SplunkQuery extends DataQuery {
  queryText?: string;
}

/** Saved settings. Everything is optional, see settings.ts for the defaults. */
export interface SplunkDataSourceOptions extends DataSourceJsonData {
  /** Name of the header whose value is stored in SplunkSecureJsonData, e.g. "Authorization" */
  httpHeaderName1?: string;

  safeMode?: boolean;
  maxRangeSeconds?: number;
  maxRows?: number;
  pageSize?: number;
  pollIntervalMs?: number;
  maxPolls?: number;
  requestTimeoutMs?: number;

  allowDangerousCommands?: boolean;
  overrideBannedCommands?: boolean;
  /** One command or regular expression per line */
  bannedCommands?: string;
}

/** Stored encrypted by Grafana and never sent back to the browser. */
export interface SplunkSecureJsonData {
  /** e.g. "Bearer <token>" */
  httpHeaderValue1?: string;
}
