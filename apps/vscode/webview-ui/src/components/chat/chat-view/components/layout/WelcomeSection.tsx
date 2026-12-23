import { BANNER_DATA, BannerAction, BannerActionType, BannerCardData } from "@shared/cline/banner"
import React, { useCallback, useMemo } from "react"
import BannerCarousel from "@/components/common/BannerCarousel"
import HistoryPreview from "@/components/history/HistoryPreview"
import { useApiConfigurationHandlers } from "@/components/settings/utils/useApiConfigurationHandlers"
import HomeHeader from "@/components/welcome/HomeHeader"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { StateServiceClient, UiServiceClient } from "@/services/grpc-client"
import { convertBannerData } from "@/utils/bannerUtils"
import { getCurrentPlatform } from "@/utils/platformUtils"
import { isRetiredProvider } from "@/utils/retiredProvider"
import { WelcomeSectionProps } from "../../types/chatTypes"

/** Banner actions that sign users in to Cline or switch them to a Cline provider; such banners are not shown. isClineUserOnly is audience targeting, not content. */
export function pushesClineProvider(banner: BannerCardData): boolean {
	return !!banner.actions?.some(
		(action) =>
			action.action === BannerActionType.ShowAccount ||
			action.action === BannerActionType.SetModel ||
			(action.action === BannerActionType.ShowApiSettings && (action.arg === "cline" || isRetiredProvider(action.arg))),
	)
}

/**
 * Welcome section shown when there's no active task
 * Includes info banner, home header, and history preview
 */
export const WelcomeSection: React.FC<WelcomeSectionProps> = ({ showHistoryView, taskHistory }) => {
	const {
		lastDismissedInfoBannerVersion,
		lastDismissedCliBannerVersion,
		lastDismissedModelBannerVersion,
		dismissedBanners,
		navigateToSettings,
	} = useExtensionState()

	const { handleFieldsChange } = useApiConfigurationHandlers()

	/**
	 * Check if a banner has been dismissed based on its ID or legacy version
	 */
	const isBannerDismissed = useCallback(
		(bannerId: string): boolean => {
			// Check if banner is in the dismissed banners list (new approach)
			if (
				dismissedBanners?.some((dismissed: { bannerId: string; dismissedAt: number }) => dismissed.bannerId === bannerId)
			) {
				return true
			}

			// Legacy version-based tracking (deprecated)
			if (bannerId.startsWith("info-banner")) {
				return (lastDismissedInfoBannerVersion ?? 0) >= 1
			}
			if (bannerId.startsWith("new-model")) {
				return (lastDismissedModelBannerVersion ?? 0) >= 1
			}
			if (bannerId.startsWith("cli-")) {
				return (lastDismissedCliBannerVersion ?? 0) >= 1
			}
			return false
		},
		[dismissedBanners, lastDismissedInfoBannerVersion, lastDismissedModelBannerVersion, lastDismissedCliBannerVersion],
	)

	/**
	 * Banner configuration from backend
	 * In production, this would come from an API/gRPC call
	 * For now, using EXAMPLE_BANNER_DATA with version-based filtering
	 */
	const bannerConfig = useMemo((): BannerCardData[] => {
		// Filter banners based on version tracking and user status
		return BANNER_DATA.filter((banner) => {
			if (isBannerDismissed(banner.id) || pushesClineProvider(banner)) {
				return false
			}

			if (banner.isClineUserOnly !== undefined) {
				return !banner.isClineUserOnly
			}

			if (banner.platforms && !banner.platforms.includes(getCurrentPlatform())) {
				return false
			}

			return true
		})
	}, [isBannerDismissed])

	/**
	 * Action handler - maps action types to actual implementations
	 */
	const handleBannerAction = useCallback(
		(action: BannerAction) => {
			switch (action.action) {
				case BannerActionType.Link:
					if (action.arg) {
						UiServiceClient.openUrl({ value: action.arg }).catch(console.error)
					}
					break

				case BannerActionType.ShowApiSettings:
					if (action.arg) {
						// Pre-select the provider before navigating
						handleFieldsChange({
							planModeApiProvider: action.arg as any,
							actModeApiProvider: action.arg as any,
						})
					}
					navigateToSettings("api-config")
					break

				case BannerActionType.ShowFeatureSettings:
					navigateToSettings("features")
					break

				case BannerActionType.InstallCli:
					StateServiceClient.installClineCli({}).catch((error) =>
						console.error("Failed to initiate CLI installation:", error),
					)
					break

				default:
					console.warn("Unknown banner action:", action.action)
			}
		},
		[handleFieldsChange, navigateToSettings],
	)

	/**
	 * Dismissal handler - updates version tracking
	 */
	const handleBannerDismiss = useCallback((bannerId: string) => {
		// !! Do not continue use these version numbers or add new banners that don't have unique IDs. !!
		// Banner versions are **deprecated**. Going forward, we are tracking which banners have
		// been dismissed using the **banner ID**.
		if (bannerId.startsWith("info-banner")) {
			StateServiceClient.updateInfoBannerVersion({ value: 1 }).catch(console.error)
		} else if (bannerId.startsWith("new-model")) {
			StateServiceClient.updateModelBannerVersion({ value: 1 }).catch(console.error)
		} else if (bannerId.startsWith("cli-")) {
			StateServiceClient.updateCliBannerVersion({ value: 1 }).catch(console.error)
		} else {
			// Mark the banner as dismissed by its ID.
			StateServiceClient.dismissBanner({ value: bannerId }).catch(console.error)
		}
	}, [])

	/**
	 * Build array of active banners for carousel
	 */
	const activeBanners = useMemo(
		() =>
			bannerConfig.map((banner) =>
				convertBannerData(banner, {
					onAction: handleBannerAction,
					onDismiss: handleBannerDismiss,
				}),
			),
		[bannerConfig, handleBannerAction, handleBannerDismiss],
	)

	return (
		<div className="flex flex-col flex-1 w-full min-h-0 p-0 m-0">
			<div className="overflow-y-auto flex flex-col pb-2.5">
				<HomeHeader />
				<BannerCarousel banners={activeBanners} />
				{taskHistory.length > 0 && <HistoryPreview showHistoryView={showHistoryView} />}
			</div>
		</div>
	)
}
