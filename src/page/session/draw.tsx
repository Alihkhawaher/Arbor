/** A picture over the whole window: seen large, and drawn on. It is never written to: with what was drawn on it, it is a new one. */

import { Circle } from "../../view/icons";
import { Button } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { Segments } from "../parts/field";
import { arbor } from "../program";
import { nameOf } from "../say";
import { type Happening, useEffect, useRef, useState } from "../view";
import { useUrl } from "./media";

interface Mark { color: string; points: [x: number, y: number][] }
interface Size { width: number; height: number }

/** While the page is open, each mark can be taken back: a picture that was made here, the one it was made from, and its marks. */
const made = new Map<string, { from: string; marks: Mark[] }>();
const COLORS = [["Red", "#e8372c"], ["Yellow", "#ffd22e"], ["Blue", "#2a7fe8"]].map(([label, value]) => ({ value, label, icon: <Circle size={12} fill={value} color={value} /> }));

const lineOf = ({ points }: Mark) => `M${points.map((point) => point.join(" ")).join("L")}`;
/** The same to the eye in a small picture and in a large one. */
const widthOf = ({ width, height }: Size) => Math.max(2, Math.hypot(width, height) / 220);

function pngOf(image: HTMLImageElement, size: Size, marks: Mark[]): string {
	const canvas = Object.assign(document.createElement("canvas"), size);
	const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
	pen.drawImage(image, 0, 0, size.width, size.height);
	Object.assign(pen, { lineWidth: widthOf(size), lineCap: "round", lineJoin: "round" });
	for (const mark of marks) {
		pen.strokeStyle = mark.color;
		pen.stroke(new Path2D(lineOf(mark)));
	}
	return canvas.toDataURL("image/png").replace(/^[^,]*,/, "");
}

/** `onDrawn`: something was drawn or taken back, and this will be the picture. It comes however the window is closed. */
export function Draw({ path, onDrawn, onClose }: { path: string; onDrawn: (picture: Promise<string>) => void; onClose: () => void }) {
	const [first] = useState(() => made.get(path) ?? { from: path, marks: [] });
	const url = useUrl(first.from);
	const [marks, setMarks] = useState(first.marks);
	const [color, setColor] = useState(COLORS[0].value);
	const [seen, setSeen] = useState<{ image: HTMLImageElement; size: Size } | null>(null);
	const draws = useRef(false);
	const last = useRef({ marks, seen, onDrawn });
	last.current = { marks, seen, onDrawn };
	useEffect(() => {
		const keys = (event: KeyboardEvent) => {
			if (event.key.toLowerCase() !== "z" || !(event.ctrlKey || event.metaKey)) return;
			event.preventDefault();
			setMarks((marks) => marks.slice(0, -1));
		};
		addEventListener("keydown", keys);
		return () => {
			removeEventListener("keydown", keys);
			const { marks, seen, onDrawn } = last.current;
			if (!seen || (marks.length === first.marks.length && marks.every((mark, at) => mark === first.marks[at]))) return;
			const keep = async () => {
				if (!marks.length) return first.from;
				const name = nameOf(first.from).replace(/\.\w+$/, "").replace(/\s+/g, "-");
				const drawn = await arbor.backend.keepFile(`${name}.png`, pngOf(seen.image, seen.size, marks));
				made.set(drawn, { from: first.from, marks });
				return drawn;
			};
			onDrawn(keep());
		};
	}, []);

	const at = ({ clientX, clientY, currentTarget }: Happening<PointerEvent>): [number, number] => {
		const { left, top, width, height } = (currentTarget as unknown as Element).getBoundingClientRect();
		return [Math.round(((clientX - left) / width) * seen!.size.width * 10) / 10, Math.round(((clientY - top) / height) * seen!.size.height * 10) / 10];
	};
	const begin = (event: Happening<PointerEvent>) => {
		if (event.button) return;
		(event.currentTarget as unknown as Element).setPointerCapture(event.pointerId);
		draws.current = true;
		const [x, y] = at(event);
		// A line without a length wouldn't be seen: this one is a point.
		setMarks([...marks, { color, points: [[x, y], [x + 0.1, y]] }]);
	};
	const go = (event: Happening<PointerEvent>) => {
		if (!draws.current) return;
		const point = at(event);
		setMarks((marks) => [...marks.slice(0, -1), ...marks.slice(-1).map((mark) => ({ ...mark, points: [...mark.points, point] }))]);
	};
	const size = seen?.size;
	return (
		<Dialog
			title={nameOf(first.from)} whole onClose={onClose}
			foot={<>
				<Segments label="Pen" value={color} options={COLORS} onChange={setColor} />
				<Button keys="Ctrl Z" disabled={!marks.length} onPress={() => setMarks(marks.slice(0, -1))}>Take back</Button>
				<Button kind="go" onPress={onClose}>Done</Button>
			</>}
		>
			<div className="sight">
				{url === null && <p className="quiet">This picture can't be shown.</p>}
				{url && (
					<div style={size && { width: `min(100cqw, ${(100 * size.width) / size.height}cqh, ${size.width}px)`, aspectRatio: `${size.width} / ${size.height}` }}>
						{/* In VS Code the file has an address of its own: only when it was asked for so may the page read what it drew. */}
						<img
							src={url} alt={nameOf(first.from)} crossOrigin="anonymous" draggable={false}
							onLoad={({ currentTarget: image }) => setSeen({ image: image as HTMLImageElement, size: { width: (image as HTMLImageElement).naturalWidth || 800, height: (image as HTMLImageElement).naturalHeight || 600 } })}
						/>
						{size && (
							<svg
								viewBox={`0 0 ${size.width} ${size.height}`} fill="none" strokeWidth={widthOf(size)} strokeLinecap="round" strokeLinejoin="round" aria-label="Draw on the picture" role="img"
								onPointerDown={begin} onPointerMove={go} onPointerUp={() => (draws.current = false)} onPointerCancel={() => (draws.current = false)}
							>
								{marks.map((mark, index) => <path key={index} d={lineOf(mark)} stroke={mark.color} />)}
							</svg>
						)}
					</div>
				)}
			</div>
		</Dialog>
	);
}
