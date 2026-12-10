// src/utils/performance.ts

const SLOW_OPERATION_MS = 500;

/**
 * Run an operation and warn in the console when it is slow.
 */
export async function measureAsync<T>(operation: string, fn: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await fn();
  } finally {
    const duration = performance.now() - start;
    if (duration > SLOW_OPERATION_MS) {
      console.warn(`Slow operation detected: ${operation} took ${duration.toFixed(0)}ms`);
    }
  }
}
