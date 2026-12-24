import type { Child } from "../view";

const line = { fill: "none", stroke: "#fff", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" };
/** One of each family of providers: a round ground of its own, and a sign. */
const SIGNS: Record<string, [ground: string, sign: Child]> = {
	claude: ["#d97757", <path d="M8 3.6v8.8M3.6 8h8.8M4.9 4.9l6.2 6.2M11.1 4.9l-6.2 6.2" {...line} />],
	openai: ["#10a37f", <path d="M8 3.4 12 5.7v4.6L8 12.6 4 10.3V5.7Z" {...line} />],
	gemini: ["#3b78e7", <path d="M8 3.2C8.4 6 10 7.6 12.8 8 10 8.4 8.4 10 8 12.8 7.6 10 6 8.4 3.2 8 6 7.6 7.6 6 8 3.2Z" fill="#fff" />],
	openrouter: ["#6467f2", <path d="M3.8 5.5h5.5L7.7 3.9M12.2 10.5H6.7l1.6 1.6" {...line} />],
	omni: ["#0e8fa3", <path d="M4.2 4.2h3.3v3.3H4.2ZM8.5 4.2h3.3v3.3H8.5ZM4.2 8.5h3.3v3.3H4.2ZM8.5 8.5h3.3v3.3H8.5Z" fill="#fff" />],
	local: ["#2e9e4f", <path d="M8 3.6 3.7 7.4h1.2v4.6h2.3V9.3h1.6V12h2.3V7.4h1.2Z" fill="#fff" />],
	cloud: ["#6b7280", <path d="M5.2 11.6a2.2 2.2 0 0 1-.3-4.4 3.1 3.1 0 0 1 6-.5 2.5 2.5 0 0 1 .4 4.9Z" fill="#fff" />],
};

/** Whose models a session has: beside its name, where the sessions have more than one provider. */
export const ProviderIcon = ({ of, size = 14 }: { of: string; size?: number }) => {
	const [ground, sign] = SIGNS[of] ?? SIGNS.cloud;
	return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7.5" fill={ground} />{sign}</svg>;
};
