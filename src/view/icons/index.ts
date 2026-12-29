/**
 * The icons Arbor uses. Their drawings are from Lucide (https://lucide.dev), ISC license, some of them from Feather, MIT
 * license: the texts are in LICENSE beside this file. `Vault`, `Key`, `CreditCard`, `Cut`, `Paste`, `Drive`, `ChartColumn` and the code around them are Arbor's.
 */

import { createElement, forwardRef } from "../element";

type Shape = string | [tag: string, attributes: Record<string, string | number>];

export interface IconProps {
	size?: number | string;
	color?: string;
	strokeWidth?: number | string;
	className?: string;
	// Anything else an <svg> takes.
	[name: string]: unknown;
}
export type Icon = (props: IconProps) => any;

function icon(...shapes: Shape[]): Icon {
	const drawn = shapes.map((shape, key) =>
		typeof shape === "string" ? createElement("path", { d: shape, key }) : createElement(shape[0], { ...shape[1], key }),
	);
	return forwardRef(({ size = 24, color = "currentColor", strokeWidth = 2, ...rest }: IconProps, ref: any) => {
		const named = "role" in rest || "title" in rest || Object.keys(rest).some((name) => name.startsWith("aria-"));
		return createElement(
			"svg",
			{
				ref,
				xmlns: "http://www.w3.org/2000/svg",
				width: size,
				height: size,
				viewBox: "0 0 24 24",
				fill: "none",
				stroke: color,
				strokeWidth,
				strokeLinecap: "round",
				strokeLinejoin: "round",
				"aria-hidden": named ? undefined : "true",
				...rest,
			},
			drawn,
		);
	}) as unknown as Icon;
}

export const Activity = /* @__PURE__ */ icon(
	"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",
);
export const AlertCircle = /* @__PURE__ */ icon(
	["circle", { cx: 12, cy: 12, r: 10 }],
	["line", { x1: 12, x2: 12, y1: 8, y2: 12 }],
	["line", { x1: 12, x2: 12.01, y1: 16, y2: 16 }],
);
export const AlertTriangle = /* @__PURE__ */ icon(
	"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",
	"M12 9v4",
	"M12 17h.01",
);
export const ArrowDown = /* @__PURE__ */ icon("M12 5v14", "m19 12-7 7-7-7");
export const ArrowDownToLine = /* @__PURE__ */ icon("M12 17V3", "m6 11 6 6 6-6", "M19 21H5");
export const ArrowLeft = /* @__PURE__ */ icon("m12 19-7-7 7-7", "M19 12H5");
export const ArrowRight = /* @__PURE__ */ icon("M5 12h14", "m12 5 7 7-7 7");
export const ArrowUpDown = /* @__PURE__ */ icon("m21 16-4 4-4-4", "M17 20V4", "m3 8 4-4 4 4", "M7 4v16");
export const ArrowUp = /* @__PURE__ */ icon("m5 12 7-7 7 7", "M12 19V5");
export const AtSign = /* @__PURE__ */ icon(["circle", { cx: 12, cy: 12, r: 4 }], "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8");
export const Bell = /* @__PURE__ */ icon(
	"M10.268 21a2 2 0 0 0 3.464 0",
	"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326",
);
export const Bookmark = /* @__PURE__ */ icon(
	"M17 3a2 2 0 0 1 2 2v15a1 1 0 0 1-1.496.868l-4.512-2.578a2 2 0 0 0-1.984 0l-4.512 2.578A1 1 0 0 1 5 20V5a2 2 0 0 1 2-2z",
);
export const Bot = /* @__PURE__ */ icon(
	"M12 8V4H8",
	["rect", { width: 16, height: 12, x: 4, y: 8, rx: 2 }],
	"M2 14h2",
	"M20 14h2",
	"M15 13v2",
	"M9 13v2",
);
export const Brain = /* @__PURE__ */ icon(
	"M12 18V5",
	"M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4",
	"M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5",
	"M17.997 5.125a4 4 0 0 1 2.526 5.77",
	"M18 18a4 4 0 0 0 2-7.464",
	"M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517",
	"M6 18a4 4 0 0 1-2-7.464",
	"M6.003 5.125a4 4 0 0 0-2.526 5.77",
);
export const ChartColumn = /* @__PURE__ */ icon("M4 21h16", "M6 17v-5", "M12 17V4", "M18 17V9");
export const Check = /* @__PURE__ */ icon("M20 6 9 17l-5-5");
export const CheckCheck = /* @__PURE__ */ icon("M18 6 7 17l-5-5", "m22 10-7.5 7.5L13 16");
export const CheckCircle = /* @__PURE__ */ icon("M21.801 10A10 10 0 1 1 17 3.335", "m9 11 3 3L22 4");
export const ChevronDown = /* @__PURE__ */ icon("m6 9 6 6 6-6");
export const ChevronLeft = /* @__PURE__ */ icon("m15 18-6-6 6-6");
export const ChevronRight = /* @__PURE__ */ icon("m9 18 6-6-6-6");
export const ChevronUp = /* @__PURE__ */ icon("m18 15-6-6-6 6");
export const ChevronsDownUp = /* @__PURE__ */ icon("m7 20 5-5 5 5", "m7 4 5 5 5-5");
export const ChevronsUpDown = /* @__PURE__ */ icon("m7 15 5 5 5-5", "m7 9 5-5 5 5");
export const Circle = /* @__PURE__ */ icon(["circle", { cx: 12, cy: 12, r: 10 }]);
export const CircleSlash = /* @__PURE__ */ icon(
	["circle", { cx: 12, cy: 12, r: 10 }],
	["line", { x1: 9, x2: 15, y1: 15, y2: 9 }],
);
export const CircleX = /* @__PURE__ */ icon(["circle", { cx: 12, cy: 12, r: 10 }], "m15 9-6 6", "m9 9 6 6");
export const Clock = /* @__PURE__ */ icon(["circle", { cx: 12, cy: 12, r: 10 }], "M12 6v6l4 2");
export const Code = /* @__PURE__ */ icon("m16 18 6-6-6-6", "m8 6-6 6 6 6");
export const Copy = /* @__PURE__ */ icon(
	["rect", { width: 14, height: 14, x: 8, y: 8, rx: 2, ry: 2 }],
	"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",
);
export const CornerDownLeft = /* @__PURE__ */ icon("M20 4v7a4 4 0 0 1-4 4H4", "m9 10-5 5 5 5");
export const Cpu = /* @__PURE__ */ icon(
	"M12 20v2",
	"M12 2v2",
	"M17 20v2",
	"M17 2v2",
	"M2 12h2",
	"M2 17h2",
	"M2 7h2",
	"M20 12h2",
	"M20 17h2",
	"M20 7h2",
	"M7 20v2",
	"M7 2v2",
	["rect", { x: 4, y: 4, width: 16, height: 16, rx: 2 }],
	["rect", { x: 8, y: 8, width: 8, height: 8, rx: 1 }],
);
export const Download = /* @__PURE__ */ icon("M12 15V3", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4", "m7 10 5 5 5-5");
export const ExternalLink = /* @__PURE__ */ icon(
	"M15 3h6v6",
	"M10 14 21 3",
	"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",
);
export const Eye = /* @__PURE__ */ icon(
	"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",
	["circle", { cx: 12, cy: 12, r: 3 }],
);
export const EyeOff = /* @__PURE__ */ icon(
	"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49",
	"M14.084 14.158a3 3 0 0 1-4.242-4.242",
	"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143",
	"m2 2 20 20",
);
export const FileCode2 = /* @__PURE__ */ icon(
	"M4 12.15V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2h-3.35",
	"M14 2v5a1 1 0 0 0 1 1h5",
	"m5 16-3 3 3 3",
	"m9 22 3-3-3-3",
);
export const FileCode = /* @__PURE__ */ icon(
	"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
	"M14 2v5a1 1 0 0 0 1 1h5",
	"M10 12.5 8 15l2 2.5",
	"m14 12.5 2 2.5-2 2.5",
);
export const File = /* @__PURE__ */ icon(
	"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
	"M14 2v5a1 1 0 0 0 1 1h5",
);
export const FilePlus = /* @__PURE__ */ icon(
	"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
	"M14 2v5a1 1 0 0 0 1 1h5",
	"M9 15h6",
	"M12 18v-6",
);
export const FilePlus2 = /* @__PURE__ */ icon(
	"M11.35 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v5.35",
	"M14 2v5a1 1 0 0 0 1 1h5",
	"M14 19h6",
	"M17 16v6",
);
export const FileText = /* @__PURE__ */ icon(
	"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
	"M14 2v5a1 1 0 0 0 1 1h5",
	"M10 9H8",
	"M16 13H8",
	"M16 17H8",
);
export const FileX = /* @__PURE__ */ icon(
	"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
	"M14 2v5a1 1 0 0 0 1 1h5",
	"m14.5 12.5-5 5",
	"m9.5 12.5 5 5",
);
export const FlaskConical = /* @__PURE__ */ icon(
	"M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2",
	"M6.453 15h11.094",
	"M8.5 2h7",
);
export const FoldVertical = /* @__PURE__ */ icon(
	"M12 22v-6",
	"M12 8V2",
	"M4 12H2",
	"M10 12H8",
	"M16 12h-2",
	"M22 12h-2",
	"m15 19-3-3-3 3",
	"m15 5-3 3-3-3",
);
export const Folder = /* @__PURE__ */ icon(
	"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
);
export const FolderLock = /* @__PURE__ */ icon(
	["rect", { width: 8, height: 5, x: 14, y: 17, rx: 1 }],
	"M10 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v2.5",
	"M20 17v-2a2 2 0 1 0-4 0v2",
);
export const FolderPlus = /* @__PURE__ */ icon(
	"M12 10v6", "M9 13h6",
	"M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
);
export const FolderOpen = /* @__PURE__ */ icon(
	"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",
);
export const FolderOpenDot = /* @__PURE__ */ icon(
	"m6 14 1.45-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.55 6a2 2 0 0 1-1.94 1.5H4a2 2 0 0 1-2-2V5c0-1.1.9-2 2-2h3.93a2 2 0 0 1 1.66.9l.82 1.2a2 2 0 0 0 1.66.9H18a2 2 0 0 1 2 2v2",
	["circle", { cx: 14, cy: 15, r: 1 }],
);
export const Funnel = /* @__PURE__ */ icon(
	"M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z",
);
export const GitBranch = /* @__PURE__ */ icon(
	"M15 6a9 9 0 0 0-9 9V3",
	["circle", { cx: 18, cy: 6, r: 3 }],
	["circle", { cx: 6, cy: 18, r: 3 }],
);
export const GitCompare = /* @__PURE__ */ icon(
	["circle", { cx: 18, cy: 18, r: 3 }],
	["circle", { cx: 6, cy: 6, r: 3 }],
	"M13 6h3a2 2 0 0 1 2 2v7",
	"M11 18H8a2 2 0 0 1-2-2V9",
);
export const Key = /* @__PURE__ */ icon(["circle", { cx: 7.5, cy: 12, r: 4.5 }], "M12 12h10", "M21 12v4.5", "M17 12v3.5");
export const CreditCard = /* @__PURE__ */ icon(["rect", { x: 2, y: 4.5, width: 20, height: 15, rx: 2 }], "M2 10h20", "M6 15h4");
export const GitMerge = /* @__PURE__ */ icon(
	["circle", { cx: 18, cy: 18, r: 3 }],
	["circle", { cx: 6, cy: 6, r: 3 }],
	"M6 21V9a9 9 0 0 0 9 9",
);
export const Globe = /* @__PURE__ */ icon(
	["circle", { cx: 12, cy: 12, r: 10 }],
	"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20",
	"M2 12h20",
);
export const HatGlasses = /* @__PURE__ */ icon(
	"M14 18a2 2 0 0 0-4 0",
	"m19 11-2.11-6.657a2 2 0 0 0-2.752-1.148l-1.276.61A2 2 0 0 1 12 4H8.5a2 2 0 0 0-1.925 1.456L5 11",
	"M2 11h20",
	["circle", { cx: 17, cy: 18, r: 3 }],
	["circle", { cx: 7, cy: 18, r: 3 }],
);
export const History = /* @__PURE__ */ icon("M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5", "M12 7v5l4 2");
export const Home = /* @__PURE__ */ icon(
	"M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8",
	"M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
);
export const Image = /* @__PURE__ */ icon(
	["rect", { width: 18, height: 18, x: 3, y: 3, rx: 2, ry: 2 }],
	["circle", { cx: 9, cy: 9, r: 2 }],
	"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21",
);
export const ImageUp = /* @__PURE__ */ icon(
	"M10.3 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10l-3.1-3.1a2 2 0 0 0-2.814.014L6 21",
	"m14 19.5 3-3 3 3",
	"M17 22v-5.5",
	["circle", { cx: 9, cy: 9, r: 2 }],
);
export const Info = /* @__PURE__ */ icon(["circle", { cx: 12, cy: 12, r: 10 }], "M12 16v-4", "M12 8h.01");
export const Laptop = /* @__PURE__ */ icon(
	"M18 5a2 2 0 0 1 2 2v8.526a2 2 0 0 0 .212.897l1.068 2.127a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45l1.068-2.127A2 2 0 0 0 4 15.526V7a2 2 0 0 1 2-2z",
	"M20.054 15.987H3.946",
);
export const Lightbulb = /* @__PURE__ */ icon(
	"M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5",
	"M9 18h6",
	"M10 22h4",
);
export const Link = /* @__PURE__ */ icon(
	"M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71",
	"M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71",
);
export const Link2 = /* @__PURE__ */ icon("M9 17H7A5 5 0 0 1 7 7h2", "M15 7h2a5 5 0 1 1 0 10h-2", [
	"line",
	{ x1: 8, x2: 16, y1: 12, y2: 12 },
]);
export const Loader2 = /* @__PURE__ */ icon("M21 12a9 9 0 1 1-6.219-8.56");
export const MessageSquare = /* @__PURE__ */ icon(
	"M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z",
);
export const MessagesSquare = /* @__PURE__ */ icon(
	"M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z",
	"M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1",
);
export const Minus = /* @__PURE__ */ icon("M5 12h14");
export const Monitor = /* @__PURE__ */ icon(
	["rect", { width: 20, height: 14, x: 2, y: 3, rx: 2 }],
	["line", { x1: 8, x2: 16, y1: 21, y2: 21 }],
	["line", { x1: 12, x2: 12, y1: 17, y2: 21 }],
);
export const MoreHorizontal = /* @__PURE__ */ icon(
	["circle", { cx: 12, cy: 12, r: 1 }],
	["circle", { cx: 19, cy: 12, r: 1 }],
	["circle", { cx: 5, cy: 12, r: 1 }],
);
export const MoreVertical = /* @__PURE__ */ icon(
	["circle", { cx: 12, cy: 12, r: 1 }],
	["circle", { cx: 12, cy: 5, r: 1 }],
	["circle", { cx: 12, cy: 19, r: 1 }],
);
export const Music2 = /* @__PURE__ */ icon(["circle", { cx: 8, cy: 18, r: 4 }], "M12 18V2l7 4");
export const Network = /* @__PURE__ */ icon(
	["rect", { x: 16, y: 16, width: 6, height: 6, rx: 1 }],
	["rect", { x: 2, y: 16, width: 6, height: 6, rx: 1 }],
	["rect", { x: 9, y: 2, width: 6, height: 6, rx: 1 }],
	"M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3",
	"M12 12V8",
);
export const Paperclip = /* @__PURE__ */ icon(
	"m16 6-8.414 8.586a2 2 0 0 0 2.829 2.829l8.414-8.586a4 4 0 1 0-5.657-5.657l-8.379 8.551a6 6 0 1 0 8.485 8.485l8.379-8.551",
);
export const Pause = /* @__PURE__ */ icon(
	["rect", { x: 14, y: 3, width: 5, height: 18, rx: 1 }],
	["rect", { x: 5, y: 3, width: 5, height: 18, rx: 1 }],
);
export const Pen = /* @__PURE__ */ icon(
	"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
);
export const Pencil = /* @__PURE__ */ icon(
	"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
	"m15 5 4 4",
);
export const Play = /* @__PURE__ */ icon("M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z");
export const Plug = /* @__PURE__ */ icon(
	"M12 22v-5",
	"M15 8V2",
	"M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z",
	"M9 8V2",
);
export const Plus = /* @__PURE__ */ icon("M5 12h14", "M12 5v14");
export const PlusCircle = /* @__PURE__ */ icon(["circle", { cx: 12, cy: 12, r: 10 }], "M8 12h8", "M12 8v8");
export const Quote = /* @__PURE__ */ icon(
	"M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z",
	"M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z",
);
export const RefreshCcw = /* @__PURE__ */ icon(
	"M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8",
	"M3 3v5h5",
	"M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16",
	"M16 16h5v5",
);
export const RefreshCw = /* @__PURE__ */ icon(
	"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
	"M21 3v5h-5",
	"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
	"M8 16H3v5",
);
export const Reply = /* @__PURE__ */ icon("M20 18v-2a4 4 0 0 0-4-4H4", "m9 17-5-5 5-5");
export const RotateCcw = /* @__PURE__ */ icon("M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5");
export const Rss = /* @__PURE__ */ icon("M4 11a9 9 0 0 1 9 9", "M4 4a16 16 0 0 1 16 16", ["circle", { cx: 5, cy: 19, r: 1 }]);
export const Search = /* @__PURE__ */ icon("m21 21-4.34-4.34", ["circle", { cx: 11, cy: 11, r: 8 }]);
export const Server = /* @__PURE__ */ icon(
	["rect", { width: 20, height: 8, x: 2, y: 2, rx: 2, ry: 2 }],
	["rect", { width: 20, height: 8, x: 2, y: 14, rx: 2, ry: 2 }],
	["line", { x1: 6, x2: 6.01, y1: 6, y2: 6 }],
	["line", { x1: 6, x2: 6.01, y1: 18, y2: 18 }],
);
export const Settings2 = /* @__PURE__ */ icon(
	"M14 17H5",
	"M19 7h-9",
	["circle", { cx: 17, cy: 17, r: 3 }],
	["circle", { cx: 7, cy: 7, r: 3 }],
);
export const Settings = /* @__PURE__ */ icon(
	"M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915",
	["circle", { cx: 12, cy: 12, r: 3 }],
);
export const Shapes = /* @__PURE__ */ icon(
	"M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z",
	["rect", { x: 3, y: 14, width: 7, height: 7, rx: 1 }],
	["circle", { cx: 17.5, cy: 17.5, r: 3.5 }],
);
export const Shield = /* @__PURE__ */ icon(
	"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
);
export const ShieldOff = /* @__PURE__ */ icon(
	"m2 2 20 20",
	"M5 5a1 1 0 0 0-1 1v7c0 5 3.5 7.5 7.67 8.94a1 1 0 0 0 .67.01c2.35-.82 4.48-1.97 5.9-3.71",
	"M9.309 3.652A12.252 12.252 0 0 0 11.24 2.28a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1v7a9.784 9.784 0 0 1-.08 1.264",
);
export const SignalHigh = /* @__PURE__ */ icon("M2 20h.01", "M7 20v-4", "M12 20v-8", "M17 20V8");
export const SignalLow = /* @__PURE__ */ icon("M2 20h.01", "M7 20v-4");
export const SignalMedium = /* @__PURE__ */ icon("M2 20h.01", "M7 20v-4", "M12 20v-8");
export const SlidersHorizontal = /* @__PURE__ */ icon(
	"M10 5H3",
	"M12 19H3",
	"M14 3v4",
	"M16 17v4",
	"M21 12h-9",
	"M21 19h-5",
	"M21 5h-7",
	"M8 10v4",
	"M8 12H3",
);
export const SquareArrowOutUpRight = /* @__PURE__ */ icon(
	"M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6",
	"m21 3-9 9",
	"M15 3h6v6",
);
export const Square = /* @__PURE__ */ icon(["rect", { width: 18, height: 18, x: 3, y: 3, rx: 2 }]);
export const SquareMinus = /* @__PURE__ */ icon(["rect", { width: 18, height: 18, x: 3, y: 3, rx: 2 }], "M8 12h8");
export const SquareTerminal = /* @__PURE__ */ icon("m7 11 2-2-2-2", "M11 13h4", [
	"rect",
	{ width: 18, height: 18, x: 3, y: 3, rx: 2, ry: 2 },
]);
export const Star = /* @__PURE__ */ icon(
	"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",
);
export const Terminal = /* @__PURE__ */ icon("M12 19h8", "m4 17 6-6-6-6");
export const Trash2 = /* @__PURE__ */ icon(
	"M10 11v6",
	"M14 11v6",
	"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6",
	"M3 6h18",
	"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
);
export const Trash = /* @__PURE__ */ icon(
	"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6",
	"M3 6h18",
	"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
);
export const Triangle = /* @__PURE__ */ icon("M13.73 4a2 2 0 0 0-3.46 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z");
export const Users = /* @__PURE__ */ icon(
	"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2",
	"M16 3.128a4 4 0 0 1 0 7.744",
	"M22 21v-2a4 4 0 0 0-3-3.87",
	["circle", { cx: 9, cy: 7, r: 4 }],
);
export const Cut = /* @__PURE__ */ icon(["circle", { cx: 6.5, cy: 18, r: 2.5 }], ["circle", { cx: 17.5, cy: 18, r: 2.5 }], "M8 16 16.5 3.5", "M16 16 7.5 3.5");
/** A board with a sheet on it. */
export const Paste = /* @__PURE__ */ icon(["rect", { x: 5, y: 4.5, width: 14, height: 17, rx: 2 }], ["rect", { x: 9, y: 2.5, width: 6, height: 4, rx: 1 }], "M9 12h6", "M9 16h4");
/** A disk drive, lying. */
export const Drive = /* @__PURE__ */ icon(["rect", { x: 2.5, y: 7.5, width: 19, height: 9, rx: 2 }], "M6 12h7", "M17.5 12h.01");
/** A safe on its two feet. */
export const Vault = /* @__PURE__ */ icon(
	["rect", { x: 3, y: 3, width: 18, height: 16, rx: 2 }], ["circle", { cx: 12, cy: 11, r: 3.5 }], "M12 11h5.5", "M7 19v2.5", "M17 19v2.5",
);
export const Video = /* @__PURE__ */ icon("m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5", [
	"rect",
	{ x: 2, y: 6, width: 14, height: 12, rx: 2 },
]);
const SPEAKER = "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z";
export const Volume2 = /* @__PURE__ */ icon(SPEAKER, "M16 9a5 5 0 0 1 0 6", "M19.364 18.364a9 9 0 0 0 0-12.728");
export const VolumeX = /* @__PURE__ */ icon(SPEAKER, "m22 9-6 6", "m16 9 6 6");
export const Wrench = /* @__PURE__ */ icon(
	"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z",
);
export const X = /* @__PURE__ */ icon("M18 6 6 18", "m6 6 12 12");
export const Zap = /* @__PURE__ */ icon(
	"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",
);
