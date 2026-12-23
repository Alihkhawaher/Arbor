import { Button } from "@/components/ui/button"

type ViewHeaderProps = {
	title: string
	onDone: () => void
}

const ViewHeader = ({ title, onDone }: ViewHeaderProps) => (
	<div className="flex justify-between items-center py-2.5 px-5 mb-[17px]">
		<h3 className="m-0 text-lg font-normal text-foreground">{title}</h3>
		<Button onClick={onDone} size="header">
			Done
		</Button>
	</div>
)

export default ViewHeader
