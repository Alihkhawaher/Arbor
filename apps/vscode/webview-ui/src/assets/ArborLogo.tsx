import { SVGProps } from "react"

/**
 * The Arbor logo, a small tree whose nodes are sessions. It takes the theme's icon colour.
 */
const ArborLogo = (props: SVGProps<SVGSVGElement>) => {
	return (
		<svg
			fill="none"
			height="50"
			role="img"
			stroke="var(--vscode-icon-foreground)"
			strokeLinecap="round"
			strokeLinejoin="round"
			strokeWidth="1.6"
			viewBox="0 0 24 24"
			width="50"
			xmlns="http://www.w3.org/2000/svg"
			{...props}>
			<title>Arbor</title>
			<path d="M12 21V12.5M12 12.5L6.4 8.6M12 12.5L17.6 8.6M12 12.5V7.2" />
			<circle cx="12" cy="4.8" r="2.3" />
			<circle cx="4.9" cy="7.5" r="2.1" />
			<circle cx="19.1" cy="7.5" r="2.1" />
			<path d="M8.5 21h7" />
		</svg>
	)
}

export default ArborLogo
