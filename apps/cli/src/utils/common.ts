import { displayName, version } from "../../package.json";

export function getCliBuildInfo() {
	return {
		name: displayName,
		version,
	};
}
