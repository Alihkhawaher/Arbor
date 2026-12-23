import ArborLogo from "@/assets/ArborLogo"

const HomeHeader = () => {
	const headingText = "What can I do for you?"

	return (
		<div className="flex flex-col items-center mb-5">
			<div className="my-7">
				<ArborLogo className="size-20" stroke="var(--vscode-foreground)" />
			</div>
			<div className="text-center flex items-center justify-center px-4">
				<h1 className="m-0 font-bold">{headingText}</h1>
			</div>
		</div>
	)
}

export default HomeHeader
