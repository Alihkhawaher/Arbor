import type { CSSProperties } from "react";
import { memo } from "react";
import { cn } from "@/lib/utils";

export interface TextShimmerProps {
	children: string;
	className?: string;
	duration?: number;
	spread?: number;
}

/** Text with a light running over it, while something is being waited for. */
export const Shimmer = memo(function Shimmer({
	children,
	className,
	duration = 2,
	spread = 2,
}: TextShimmerProps) {
	return (
		<p
			className={cn(
				"relative inline-block bg-[length:250%_100%,auto] bg-clip-text text-transparent",
				"[--bg:linear-gradient(90deg,#0000_calc(50%-var(--spread)),var(--color-background),#0000_calc(50%+var(--spread)))] [background-repeat:no-repeat,padding-box]",
				className,
			)}
			style={
				{
					"--spread": `${children.length * spread}px`,
					animation: `text-shimmer ${duration}s linear infinite`,
					backgroundImage:
						"var(--bg), linear-gradient(var(--color-muted-foreground), var(--color-muted-foreground))",
				} as CSSProperties
			}
		>
			{children}
		</p>
	);
});
