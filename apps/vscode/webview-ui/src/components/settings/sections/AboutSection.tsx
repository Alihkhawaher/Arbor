import { EmptyRequest } from "@shared/proto/cline/common"
import { VSCodeLink } from "@vscode/webview-ui-toolkit/react"
import { PLATFORM_CONFIG } from "@/config/platform.config"
import { FileServiceClient } from "@/services/grpc-client"
import Section from "../Section"

// Fork: this page is about Arbor.
const ARBOR_REPOSITORY = "https://github.com/Alihkhawaher/Arbor"

interface AboutSectionProps {
	version: string
	extensionVariant?: "legacy" | "next"
	renderSectionHeader: (tabId: string) => JSX.Element | null
}

const VARIANT_LABELS: Record<"legacy" | "next", string> = {
	legacy: "Legacy",
	next: "Next",
}

const AboutSection = ({ version, extensionVariant, renderSectionHeader }: AboutSectionProps) => {
	return (
		<div>
			{renderSectionHeader("about")}
			<Section>
				<div className="flex px-4 flex-col gap-2">
					<h2 className="text-lg font-semibold">
						Arbor v{version}
						{extensionVariant && (
							<span className="ml-2 text-sm font-normal text-description">
								({VARIANT_LABELS[extensionVariant]})
							</span>
						)}
					</h2>
					<p>
						An AI coding agent for VS Code. It creates and edits files, explores large projects, uses the browser and
						runs commands, after you grant permission.
					</p>
					<p>
						Based on <VSCodeLink href="https://github.com/cline/cline">Cline</VSCodeLink>, under the Apache 2.0
						license. Arbor is a separate project: please report its problems to Arbor, not to Cline.
					</p>

					<h3 className="text-md font-semibold">Development</h3>
					<p>
						<VSCodeLink href={ARBOR_REPOSITORY}>GitHub</VSCodeLink>
						{" • "}
						<VSCodeLink href={`${ARBOR_REPOSITORY}/issues`}>Issues</VSCodeLink>
						{PLATFORM_CONFIG.supportsThirdPartyNotices && (
							<>
								{" • "}
								<VSCodeLink
									href="#"
									onClick={(e) => {
										e.preventDefault()
										FileServiceClient.openThirdPartyNotices(EmptyRequest.create()).catch(console.error)
									}}>
									Third-Party Notices
								</VSCodeLink>
							</>
						)}
					</p>
				</div>
			</Section>
		</div>
	)
}

export default AboutSection
