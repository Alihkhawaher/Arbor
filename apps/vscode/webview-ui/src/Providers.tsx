import { HeroUIProvider } from "@heroui/react"
import { type ReactNode } from "react"
import { CustomPostHogProvider } from "./CustomPostHogProvider"
import { ExtensionStateContextProvider } from "./context/ExtensionStateContext"

export function Providers({ children }: { children: ReactNode }) {
	return (
		<ExtensionStateContextProvider>
			<CustomPostHogProvider>
				<HeroUIProvider>{children}</HeroUIProvider>
			</CustomPostHogProvider>
		</ExtensionStateContextProvider>
	)
}
