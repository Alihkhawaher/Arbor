import { describe, expect, it, mock } from "bun:test"
import { FeatureFlag } from "@/shared/services/feature-flags/feature-flags"
import type { FeatureFlagsAndPayloads, FeatureFlagsSettings, IFeatureFlagsProvider } from "./providers/IFeatureFlagsProvider"

mock.module("../telemetry", () => ({
	telemetryService: { capture: () => undefined },
}))

type PendingPoll = {
	distinctId?: string
	resolve: (value: FeatureFlagsAndPayloads) => void
	reject: (error: Error) => void
}

class DeferredFeatureFlagsProvider implements IFeatureFlagsProvider {
	readonly pending: PendingPoll[] = []

	getAllFlagsAndPayloads(options: { distinctId?: string }): Promise<FeatureFlagsAndPayloads | undefined> {
		return new Promise((resolve, reject) => {
			this.pending.push({ distinctId: options.distinctId, resolve, reject })
		})
	}

	isEnabled(): boolean {
		return true
	}

	getSettings(): FeatureFlagsSettings {
		return { enabled: true }
	}

	async dispose(): Promise<void> {}
}

describe("FeatureFlagsService", () => {
	it("does not treat a payload as an enabled flag", async () => {
		const { FeatureFlagsService } = await import("./FeatureFlagsService")
		const provider = new DeferredFeatureFlagsProvider()
		const service = new FeatureFlagsService(provider)
		const poll = service.poll(null)
		provider.pending[0].resolve({
			featureFlags: { [FeatureFlag.REMOTE_BANNERS]: false },
			featureFlagPayloads: { [FeatureFlag.REMOTE_BANNERS]: { title: "Payload" } },
		})
		await poll
		expect(service.getBooleanFlagEnabled(FeatureFlag.REMOTE_BANNERS)).toBe(false)
	})

	it("keeps the last good flags when a later fetch fails", async () => {
		const { FeatureFlagsService } = await import("./FeatureFlagsService")
		const provider = new DeferredFeatureFlagsProvider()
		const service = new FeatureFlagsService(provider)
		const first = service.poll(null)
		provider.pending[0].resolve({ featureFlags: { [FeatureFlag.WORKTREES]: true } })
		await first

		const second = service.poll("account-123")
		provider.pending[1].reject(new Error("network down"))
		await expect(second).rejects.toThrow("network down")
		expect(service.getBooleanFlagEnabled(FeatureFlag.WORKTREES)).toBe(true)
	})

	it("keeps the authenticated result when an older anonymous poll resolves last", async () => {
		const { FeatureFlagsService } = await import("./FeatureFlagsService")
		const provider = new DeferredFeatureFlagsProvider()
		const service = new FeatureFlagsService(provider)

		const anonymousPoll = service.poll(null)
		const authenticatedPoll = service.poll("account-123")

		expect(provider.pending.map((request) => request.distinctId)).toEqual([undefined, "account-123"])

		provider.pending[1].resolve({ featureFlags: { [FeatureFlag.WORKTREES]: true } })
		await authenticatedPoll
		expect(service.getBooleanFlagEnabled(FeatureFlag.WORKTREES)).toBe(true)

		provider.pending[0].resolve({ featureFlags: { [FeatureFlag.WORKTREES]: false } })
		await anonymousPoll
		expect(service.getBooleanFlagEnabled(FeatureFlag.WORKTREES)).toBe(true)
	})
})
