import { short } from "../say";

export interface Bar {
	/** Under it, where there is room: the first and the last. */
	name: string;
	/** From below. */
	parts: [lower: number, upper: number];
	/** All about it, when it is pointed at. */
	tip: string;
}

/** The next round number: 1, 2 or 5 with noughts. */
export function round(most: number): number {
	const ten = 10 ** Math.floor(Math.log10(Math.max(most, 1)));
	return [1, 2, 5, 10].map((times) => times * ten).find((value) => value >= most) as number;
}

/** Amounts side by side, each in two parts of one colour. The same numbers stand in a table beside it: this one is only seen. */
export function Bars({ bars, names, label }: { bars: Bar[]; names: [lower: string, upper: string]; label: string }) {
	const top = round(Math.max(0, ...bars.map(({ parts: [lower, upper] }) => lower + upper)));
	return (
		<figure className="bars">
			<figcaption>
				<span>{label}</span>
				<span className="number"><i className="lower" />{names[0]}</span>
				<span className="number"><i />{names[1]}</span>
			</figcaption>
			<div className="plot" aria-hidden="true">
				{[top, top / 2].map((value) => <span key={value} className="number" style={{ bottom: `${(100 * value) / top}%` }}>{short(value)}</span>)}
				{bars.map(({ name, parts: [lower, upper], tip }, index) => (
					<div key={`${name} ${index}`} data-tip={tip}>
						{upper > 0 && <i style={{ height: `${(100 * upper) / top}%` }} />}
						{lower > 0 && <i className="lower" style={{ height: `${(100 * lower) / top}%` }} />}
					</div>
				))}
			</div>
			<div className="under number"><span>{bars[0]?.name}</span><span>{bars.length > 1 && bars.at(-1)?.name}</span></div>
		</figure>
	);
}
