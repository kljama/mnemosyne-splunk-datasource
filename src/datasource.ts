import {
  DataFrame,
  DataQueryError,
  DataQueryRequest,
  DataQueryResponse,
  DataSourceApi,
  DataSourceInstanceSettings,
  LoadingState,
  MetricFindValue,
  QueryFixAction,
  ScopedVars,
} from '@grafana/data';
import { getTemplateSrv } from '@grafana/runtime';
import { Observable } from 'rxjs';
import { toDataFrame, visibleColumns } from './frames';
import { CommandGuard, createCommandGuard } from './guardrails';
import { ResolvedSettings, resolveSettings } from './settings';
import { addFilter, ensureSearchCommand, interpolateSpl } from './spl';
import { SplunkClient } from './splunkClient';
import type { SplunkDataSourceOptions, SplunkQuery } from './types';

// Variables use a short window to stay cheap. `earliest=` in the SPL overrides it.
const VARIABLE_EARLIEST = '-15m';
const VARIABLE_LATEST = 'now';

function toSplunkTime(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class DataSource extends DataSourceApi<SplunkQuery, SplunkDataSourceOptions> {
  private readonly settings: ResolvedSettings;
  private readonly client: SplunkClient;
  private readonly guard: CommandGuard;

  constructor(instanceSettings: DataSourceInstanceSettings<SplunkDataSourceOptions>) {
    super(instanceSettings);
    this.settings = resolveSettings(instanceSettings.jsonData);
    // Grafana's proxy URL, e.g. /api/datasources/proxy/uid/<UID>
    this.client = new SplunkClient((instanceSettings.url ?? '').replace(/\/+$/, ''), this.settings);
    this.guard = createCommandGuard(this.settings.bannedCommands);
  }

  /** Returns the reason why a search is blocked, or null. Used by the editors as well. */
  checkGuardrails(spl: string): string | null {
    return this.settings.allowDangerousCommands ? null : this.guard(spl);
  }

  filterQuery(query: SplunkQuery): boolean {
    return !query.hide && Boolean(query.queryText?.trim());
  }

  /** The "filter for value" and "filter out value" buttons in the details of a log line. */
  modifyQuery(query: SplunkQuery, { type, options }: QueryFixAction): SplunkQuery {
    if (!options?.key || (type !== 'ADD_FILTER' && type !== 'ADD_FILTER_OUT')) {
      return query;
    }
    const queryText = addFilter(query.queryText ?? '', options.key, options.value ?? '', type === 'ADD_FILTER_OUT');
    return { ...query, queryText };
  }

  // Grafana unsubscribes when a panel is refreshed or closed. That stops the polling and deletes the Splunk job.
  query(request: DataQueryRequest<SplunkQuery>): Observable<DataQueryResponse> {
    return new Observable((subscriber) => {
      const controller = new AbortController();
      this.runQueries(request, controller.signal).then(
        (response) => {
          subscriber.next(response);
          subscriber.complete();
        },
        (err) => subscriber.error(err)
      );
      return () => controller.abort();
    });
  }

  private async runQueries(request: DataQueryRequest<SplunkQuery>, signal: AbortSignal): Promise<DataQueryResponse> {
    const targets = request.targets.filter((target) => this.filterQuery(target));
    const { from, to } = request.range;
    const { safeMode, maxRangeSeconds } = this.settings;

    const rangeSeconds = Math.ceil((to.valueOf() - from.valueOf()) / 1000);
    if (targets.length && safeMode && maxRangeSeconds > 0 && rangeSeconds > maxRangeSeconds) {
      const message =
        `The time range (${rangeSeconds} s) exceeds the limit of this data source (${maxRangeSeconds} s). ` +
        'Choose a shorter range or raise "Max time range" in the data source settings.';
      return { data: [], errors: [{ message, refId: targets[0].refId }], state: LoadingState.Error };
    }

    const data: DataFrame[] = [];
    const errors: DataQueryError[] = [];
    const earliest = toSplunkTime(from.toDate());
    const latest = toSplunkTime(to.toDate());
    await Promise.all(
      targets.map(async ({ refId, queryText }, i) => {
        try {
          const spl = this.prepare(queryText ?? '', request.scopedVars);
          data[i] = toDataFrame(refId, await this.client.search(spl, earliest, latest, signal));
        } catch (err) {
          errors.push({ refId, message: errorMessage(err) });
        }
      })
    );
    // Keeps the order of the queries and closes the gaps of failed ones.
    const frames = data.filter(Boolean);
    return errors.length
      ? { data: frames, errors, state: LoadingState.Error }
      : { data: frames, state: LoadingState.Done };
  }

  async metricFindQuery(
    query: SplunkQuery | string,
    options?: { scopedVars?: ScopedVars }
  ): Promise<MetricFindValue[]> {
    const text = typeof query === 'string' ? query : (query?.queryText ?? '');
    if (!text.trim()) {
      return [];
    }
    const spl = this.prepare(text, options?.scopedVars ?? {});
    const { rows, fields } = await this.client.search(spl, VARIABLE_EARLIEST, VARIABLE_LATEST);
    const column = visibleColumns(fields, rows)[0]?.source;
    if (!column) {
      return [];
    }
    return rows
      .flatMap((row) => row[column])
      .filter((value) => value !== null && value !== undefined && value !== '')
      .map((value) => ({ text: String(value), value: String(value) }));
  }

  async testDatasource() {
    try {
      await this.client.ping();
      return { status: 'success', message: 'Connected to Splunk' };
    } catch (err) {
      return { status: 'error', message: errorMessage(err) };
    }
  }

  /** Interpolates first, so that a variable cannot smuggle in a banned command. */
  private prepare(text: string, scopedVars: ScopedVars): string {
    const spl = ensureSearchCommand(interpolateSpl(text, scopedVars, getTemplateSrv()));
    const blocked = this.checkGuardrails(spl);
    if (blocked) {
      throw new Error(blocked);
    }
    return spl;
  }
}
