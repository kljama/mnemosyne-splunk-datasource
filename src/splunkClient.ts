import { getBackendSrv } from '@grafana/runtime';
import { firstValueFrom, fromEvent, identity, takeUntil, timeout, TimeoutError } from 'rxjs';
import type { ResolvedSettings } from './settings';

export type SplunkRow = Record<string, unknown>;
export interface SplunkField {
  name: string;
  type?: string;
}
export interface SplunkMessage {
  type: string;
  text: string;
}
export interface SearchResult {
  fields: SplunkField[];
  rows: SplunkRow[];
  /** True if "Max rows" cut off the result */
  hasMore: boolean;
  messages: SplunkMessage[];
  /** True for searches such as `stats` or `table`, false for raw events */
  isReport: boolean;
}

interface JobStatus {
  isDone?: boolean;
  isFailed?: boolean;
  dispatchState?: string;
  resultCount?: number | string;
  /** The part of the search from the first transforming command on */
  reportSearch?: string;
  messages?: SplunkMessage[];
}
interface ResultsPage {
  results?: SplunkRow[];
  fields?: SplunkField[];
}

const JOBS = '/services/search/jobs';
const RESULTS = '/services/search/v2/jobs';
const FIRST_POLL_DELAY_MS = 50;

export class CancelledError extends Error {
  constructor() {
    super('Query was cancelled');
  }
}

/** Prefers the reason given by Splunk over the generic HTTP status text. */
export function describeError(err: any): string {
  const messages: SplunkMessage[] | undefined = err?.data?.messages;
  const text = Array.isArray(messages) ? joinMessages(messages) : '';
  if (text) {
    return text;
  }
  const detail: string = err?.data?.message || err?.message || '';
  if (!err?.status) {
    return detail || 'Request to Splunk failed';
  }
  const status = `HTTP ${err.status} ${err.statusText ?? ''}`.trim();
  // Grafana repeats the status text as message if the response has no body.
  return detail && detail !== err.statusText ? `${status}: ${detail}` : status;
}

/** Splunk often repeats one text as FATAL and ERROR. */
function joinMessages(messages: SplunkMessage[]): string {
  return [...new Set(messages.map((m) => m.text).filter(Boolean))].join(' ');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CancelledError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Talks to the Splunk REST API through Grafana's data source proxy. */
export class SplunkClient {
  constructor(
    private readonly baseUrl: string,
    private readonly settings: ResolvedSettings
  ) {}

  async ping(): Promise<void> {
    await this.request('GET', '/services/server/info?output_mode=json');
  }

  /** Runs a search and always removes its job from Splunk, also after an error or a cancelled query. */
  async search(spl: string, earliest: string, latest: string, signal?: AbortSignal): Promise<SearchResult> {
    if (signal?.aborted) {
      throw new CancelledError();
    }
    const sid = await this.createJob(spl, earliest, latest);
    try {
      const status = await this.waitForJob(sid, signal);
      const available = Number(status.resultCount ?? Infinity);
      const { rows, fields } = await this.fetchRows(sid, available, signal);
      return {
        rows,
        fields,
        hasMore: Number.isFinite(available) && available > rows.length,
        messages: status.messages ?? [],
        isReport: Boolean(status.reportSearch),
      };
    } finally {
      // The result does not depend on the cleanup, so do not wait for it.
      void this.deleteJob(sid);
    }
  }

  private async createJob(spl: string, earliest: string, latest: string): Promise<string> {
    const { maxRows, pollIntervalMs, requestTimeoutMs } = this.settings;
    const form = new URLSearchParams({
      // Lets Splunk stop as soon as it has enough events. One more than needed shows that the result was cut off.
      // Splunk tolerates a "|" at the end of a search, but not in front of another command.
      search: maxRows > 0 ? `${spl.replace(/[\s|]+$/, '')}\n| head ${maxRows + 1}` : spl,
      earliest_time: earliest,
      latest_time: latest,
      output_mode: 'json',
      // Like Splunk Web: extracts the fields of raw events, but not for reports, which do not need them.
      adhoc_search_level: 'smart',
      // Splunk stops the job by itself if nobody asks for it any more, e.g. because the browser tab was closed.
      auto_cancel: String(60 + Math.ceil((pollIntervalMs + requestTimeoutMs) / 1000)),
    });
    // Not cancellable on purpose: without the sid from the response the job could not be deleted.
    const data = await this.request<{ sid?: string }>('POST', JOBS, { body: form.toString() });
    if (!data?.sid) {
      throw new Error('Splunk did not return a search job. Check that the URL points to the management port (8089).');
    }
    return data.sid;
  }

  private async waitForJob(sid: string, signal?: AbortSignal): Promise<JobStatus> {
    const { maxPolls, pollIntervalMs } = this.settings;
    const maxWaitMs = maxPolls * pollIntervalMs;
    const start = Date.now();
    // Most searches are done within a fraction of a second, so ask often at first and then less and less.
    for (let delay = FIRST_POLL_DELAY_MS; ; delay *= 2) {
      const data = await this.request<{ entry?: Array<{ content?: JobStatus }> }>(
        'GET',
        `${JOBS}/${encodeURIComponent(sid)}?output_mode=json`,
        { signal }
      );
      const status = data?.entry?.[0]?.content ?? {};
      const state = status.dispatchState ?? '';

      // Splunk also reports failed and cancelled jobs as done.
      if (status.isFailed || state === 'FAILED' || (status.isDone && state && state !== 'DONE')) {
        throw new Error(joinMessages(status.messages ?? []) || `Splunk search ended with state ${state}`);
      }
      if (status.isDone || state === 'DONE') {
        return status;
      }
      if (Date.now() - start >= maxWaitMs) {
        throw new Error(
          `Splunk search was still ${state || 'running'} after ${maxWaitMs / 1000} s. ` +
            'Narrow the search or raise "Max polls" in the data source settings.'
        );
      }
      await sleep(Math.min(delay, pollIntervalMs), signal);
    }
  }

  private async fetchRows(
    sid: string,
    available: number,
    signal?: AbortSignal
  ): Promise<{ rows: SplunkRow[]; fields: SplunkField[] }> {
    const { pageSize, maxRows } = this.settings;
    const limit = Math.min(maxRows || Infinity, available);
    const rows: SplunkRow[] = [];
    const fields = new Map<string, SplunkField>();

    while (rows.length < limit) {
      const count = Math.min(pageSize, limit - rows.length);
      const page = await this.request<ResultsPage>(
        'GET',
        `${RESULTS}/${encodeURIComponent(sid)}/results?output_mode=json&count=${count}&offset=${rows.length}`,
        { signal }
      );
      const results = page?.results ?? [];
      // Pages of raw events can have different fields.
      for (const field of page?.fields ?? []) {
        if (!fields.has(field.name)) {
          fields.set(field.name, field);
        }
      }
      for (const row of results) {
        rows.push(row);
      }
      if (results.length < count) {
        break;
      }
    }
    return { rows, fields: [...fields.values()] };
  }

  private async deleteJob(sid: string): Promise<void> {
    try {
      await this.request('DELETE', `${JOBS}/${encodeURIComponent(sid)}?output_mode=json`);
    } catch (err) {
      console.warn('Could not delete the Splunk search job', sid, err);
    }
  }

  private async request<T>(
    method: string,
    path: string,
    { body, signal }: { body?: string; signal?: AbortSignal } = {}
  ): Promise<T> {
    if (signal?.aborted) {
      throw new CancelledError();
    }
    const { requestTimeoutMs } = this.settings;
    const response = getBackendSrv()
      .fetch<T>({
        url: this.baseUrl + path,
        method,
        data: body,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/x-www-form-urlencoded' },
        showErrorAlert: false,
      })
      .pipe(
        requestTimeoutMs > 0 ? timeout(requestTimeoutMs) : identity,
        signal ? takeUntil(fromEvent(signal, 'abort')) : identity
      );
    try {
      return (await firstValueFrom(response)).data;
    } catch (err) {
      if (signal?.aborted) {
        throw new CancelledError();
      }
      if (err instanceof TimeoutError) {
        throw new Error(`Splunk did not answer within ${requestTimeoutMs} ms`);
      }
      throw new Error(describeError(err));
    }
  }
}
