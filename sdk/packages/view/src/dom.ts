import "./events";
import { act, batch, createPortal, flushSync } from "./tree";

const version = "18.3.1";

export {
	act,
	batch as unstable_batchedUpdates,
	createPortal,
	flushSync,
	version,
};
export default {
	act,
	createPortal,
	flushSync,
	unstable_batchedUpdates: batch,
	version,
};
