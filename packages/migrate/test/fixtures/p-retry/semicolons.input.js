import pRetry from 'p-retry';

export const a = () => pRetry(async (n) => n, { retries: 1 });
