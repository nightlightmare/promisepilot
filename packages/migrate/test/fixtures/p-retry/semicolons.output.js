import { retry } from 'promisepilot';

export const a = () => retry(async ({ attempt: n }) => n, { retries: 1, minDelay: 1000, maxDelay: Infinity, jitter: 'none' });
