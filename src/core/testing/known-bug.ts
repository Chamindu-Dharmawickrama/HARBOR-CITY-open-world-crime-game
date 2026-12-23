import { it } from 'vitest';

/**
 * Tests that show an error which is known but not fixed yet (docs/TESTING_AND_QUALITY_ASSURANCE_PLAN.md
 * section 7). They describe the right behaviour, so today they fail, and Vitest expects them to. The
 * task that fixes the error turns `knownBug` into `it`: a fixed error with the mark still on it fails
 * the run.
 *
 * `it.fails` alone is satisfied by any exception. A test that breaks for another reason (a renamed
 * method, a car that never reached the wall) would then look like the known error for ever. So only a
 * failed expectation counts here. Everything else, including a broken `given`, fails the run.
 *
 * With the environment variable VITE_SHOW_BUGS=1 they run as ordinary tests and print how each one fails.
 */
export function knownBug(name: string, body: () => void | Promise<void>, timeout?: number): void {
  if (import.meta.env['VITE_SHOW_BUGS'] === '1') {
    it(name, body, timeout);
    return;
  }
  it.fails(
    name,
    async () => {
      try {
        await body();
      } catch (error) {
        if (isFailedExpectation(error)) throw error;
        // Returning makes the test pass, which `it.fails` reports as an error: exactly what is wanted.
        console.error(`"${name}" stopped before it could show the known bug:`, error);
      }
    },
    timeout,
  );
}

/** What has to be true before a test can say anything, for example that the car reached the wall. */
export function given(condition: boolean, what: string): asserts condition {
  if (!condition) throw new Error(`Precondition not met: ${what}`);
}

function isFailedExpectation(error: unknown): boolean {
  return error instanceof Error && error.name === 'AssertionError';
}
