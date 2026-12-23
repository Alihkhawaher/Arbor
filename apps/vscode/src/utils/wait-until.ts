/** Waits until `check` says true; rejects after `timeout` ms. */
export async function waitUntil(
	check: () => boolean | Promise<boolean>,
	{ timeout, interval = 20 }: { timeout: number; interval?: number },
): Promise<void> {
	const end = Date.now() + timeout
	while (!(await check())) {
		if (Date.now() >= end) {
			throw new Error(`Timed out after ${timeout} ms`)
		}
		await new Promise((resolve) => setTimeout(resolve, interval))
	}
}
