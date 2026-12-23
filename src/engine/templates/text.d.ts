/** The build puts these files into the program as they are. */
declare module "*.md" {
	const text: string;
	export default text;
}
declare module "*.ps1" {
	const text: string;
	export default text;
}
declare module "*.sh" {
	const text: string;
	export default text;
}
