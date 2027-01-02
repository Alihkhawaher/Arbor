/** The build puts a drawing into the page as its text. */
declare module "*.svg" {
	const text: string;
	export default text;
}
