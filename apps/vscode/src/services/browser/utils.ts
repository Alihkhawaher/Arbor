import * as path from "node:path"
import { Browser, detectBrowserPlatform, getInstalledBrowsers, install, resolveBuildId } from "@puppeteer/browsers"
import { HostProvider } from "@/hosts/host-provider"
import { findInstalledBrowser } from "@/sdk/browser"

/**
 * Arbor: the program of a browser to control: Chrome or Edge as installed on this computer. Without either, a Chrome of
 * its own is downloaded once into the extension's storage.
 */
export async function ensureBrowser(): Promise<string> {
	const installed = findInstalledBrowser()
	if (installed) {
		return installed
	}
	const cacheDir = path.join(HostProvider.get().globalStorageFsPath, "puppeteer")
	const downloaded = (await getInstalledBrowsers({ cacheDir })).find((one) => one.browser === Browser.CHROME)
	if (downloaded) {
		return downloaded.executablePath
	}
	const platform = detectBrowserPlatform()
	if (!platform) {
		throw new Error("No Chrome or Edge was found, and there is none to download for this computer.")
	}
	const buildId = await resolveBuildId(Browser.CHROME, platform, "stable")
	return (await install({ browser: Browser.CHROME, buildId, cacheDir, platform })).executablePath
}
