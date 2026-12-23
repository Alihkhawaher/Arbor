import { version } from "../../package.json";
import { writeln } from "../utils/output";

export const RELEASES_URL =
	"https://github.com/Alihkhawaher/Arbor/releases/latest";

// Arbor: it is not on npm. Cline's updater installed Cline's own CLI from there.
/** Says which version this is and where the newest one is. */
export function showUpdateSource(): void {
	writeln(`This is version ${version}. The newest one is at ${RELEASES_URL}`);
}
