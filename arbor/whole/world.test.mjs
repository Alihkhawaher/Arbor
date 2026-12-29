import assert from "node:assert/strict"
import { test } from "node:test"
import { nobodysHome } from "./world.mjs"

for (const [user, asked, sign, may] of [
	["WDAGUtilityAccount", undefined, false, true],
	["WDAGUtilityAccount", undefined, true, true],
	["WDAGUtilityAccount", true, false, true],
	["WDAGUtilityAccount", true, true, true],
	["nora", undefined, false, false],
	["nora", undefined, true, false],
	["nora", true, false, false],
	["nora", true, true, true],
])
	test(`${user}, ${asked ? "with" : "without"} --throwaway-vm, ${sign ? "with" : "without"} the file: ${may ? "starts" : "refused"}`, () =>
		assert.equal(nobodysHome(user, asked, sign), may))
