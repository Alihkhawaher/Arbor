/** Files that are taken in as they are, `with { type: "text" }`: the program is one file and finds nothing beside it. */

declare module "*.md" {
	const text: string;
	export default text;
}
declare module "*.mjs" {
	const text: string;
	export default text;
}
