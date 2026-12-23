import { expect, test } from "bun:test";
import { Fragment, isValidElement } from "./element";
import { type Child, memo } from "./index";

test("JSX becomes this runtime's elements, with its key apart", () => {
	const Row = memo(({ name }: { name: string; children?: Child }) => <b onClick={(event) => event.currentTarget.click()}>{name}</b>);
	const row = <Row key={7} name="a" />;
	expect(isValidElement(row)).toBe(true);
	expect(row).toMatchObject({ key: "7", props: { name: "a" } });
	const list = <>{[row]}</>;
	expect(list.type).toBe(Fragment);
	// @ts-expect-error: a property that isn't there is found by the types.
	expect(<Row nam="a" />).toBeTruthy();
});
