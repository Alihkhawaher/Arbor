import { Browser, launch, Page } from "puppeteer-core"
import TurndownService from "turndown"
import { StateManager } from "@/core/storage/StateManager"
import { ensureBrowser } from "./utils"

export class UrlContentFetcher {
	private browser?: Browser
	private page?: Page

	async launchBrowser(): Promise<void> {
		if (this.browser) {
			return
		}
		const executablePath = await ensureBrowser()
		// Read browser settings from globalState for custom args only
		const browserSettings = StateManager.get().getGlobalSettingsKey("browserSettings")
		const customArgsStr = browserSettings.customArgs || ""
		const customArgs = customArgsStr.trim() ? customArgsStr.split(/\s+/) : []
		this.browser = await launch({
			args: [
				"--user-agent=Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
				...customArgs, // Append user-provided custom arguments
			],
			executablePath,
		})
		// (latest version of puppeteer does not add headless to user agent)
		this.page = await this.browser?.newPage()
	}

	async closeBrowser(): Promise<void> {
		await this.browser?.close()
		this.browser = undefined
		this.page = undefined
	}

	// must make sure to call launchBrowser before and closeBrowser after using this
	async urlToMarkdown(url: string): Promise<string> {
		if (!this.browser || !this.page) {
			throw new Error("Browser not initialized")
		}
		/*
		- networkidle2 is equivalent to playwright's networkidle where it waits until there are no more than 2 network connections for at least 500 ms.
		- domcontentloaded is when the basic DOM is loaded
		this should be sufficient for most doc sites
		*/
		await this.page.goto(url, {
			timeout: 10_000,
			waitUntil: ["domcontentloaded", "networkidle2"],
		})
		// Arbor: the page itself leaves out what is no content. A string, so the bundler can't change it.
		const html = await this.page.evaluate(`(() => {
			for (const element of document.querySelectorAll("script, style, nav, footer, header")) element.remove()
			return document.documentElement.outerHTML
		})()`)

		// convert cleaned HTML to markdown
		const turndownService = new TurndownService()
		const markdown = turndownService.turndown(String(html))

		return markdown
	}
}
