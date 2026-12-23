/** Runs before the tests of every file (`bunfig.toml`). */

import { afterAll } from "bun:test";
import { madeUpHome, removeFolders } from "./folder";

madeUpHome();
afterAll(removeFolders);
