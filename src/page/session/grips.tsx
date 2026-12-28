/** What the context holds as a line, with a grip for where the older part leaves, and one for how much of the chat's end stays then. */

import type { ContextUse, SessionInfo } from "../../api";
import { Link } from "../parts/button";
import { Progress } from "../parts/mark";
import { arbor, run } from "../program";
import { lasted, short } from "../say";
import { useEffect, useState } from "../view";

export function Grips({ info: { id, usage, stays: own }, use, all }: { info: SessionInfo; use: ContextUse; all: number }) {
	const { window, compactAt, least, mostStays } = use;
	const [held, setHeld] = useState<{ limit?: number; stays?: number }>({});
	// What the engine made of it stands there from then on.
	useEffect(() => setHeld({}), [use]);
	if (!window) return null;
	const stays = held.stays ?? use.stays;
	const limit = held.limit ?? compactAt;
	const speed = usage?.readSpeed;
	const reads = speed ? `, read anew in about ${lasted((1000 * stays) / speed)}` : "";
	const drop = () => {
		if (Object.keys(held).length) void run(arbor.backend.change(id, held)).then((well) => well || setHeld({}));
	};
	const grip = (name: "limit" | "stays", value: number, from: number, to: number, label: string) => (
		<input
			type="range" className={name} min={0} max={window} step={1000} value={value} aria-label={label} aria-valuetext={`${short(value)} tokens`} data-tip={`${label}: ${short(value)}`}
			onChange={(event) => setHeld({ [name]: Math.min(to, Math.max(from, Number(event.target.value))) })} onPointerUp={drop} onKeyUp={drop}
		/>
	);
	return (
		<>
			<div className="grips">
				<Progress value={all} max={window} label="How full the context is" />
				{least > 0 && grip("limit", limit, least, window, "Where the older part leaves")}
				{mostStays > 0 && grip("stays", stays, 0, mostStays, "How much stays then")}
			</div>
			{held.limit !== undefined && <p className="quiet">The older part leaves at {short(limit)}.</p>}
			{mostStays > 0 && (
				<p className="quiet stays">
					Of the chat's end {short(stays)} stay word for word then{reads}.{own !== null && <> <Link tip="As the settings say" onPress={() => void run(arbor.backend.change(id, { stays: null }))}>Default</Link></>}
				</p>
			)}
		</>
	);
}
