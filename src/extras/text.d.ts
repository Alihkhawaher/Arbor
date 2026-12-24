/** Bun puts the text of such a file into the bundle. */
declare module "*.txt" {
	const text: string;
	export default text;
}
