/**
 * HTTP as every part uses it, over Node's own `http`: its `fetch` gives up after five minutes of silence, and a long prompt
 * is read for longer. A stop ends it at once, the connecting and every silence have their limits, and what goes wrong is told
 * apart (`NetError`). And which paths of files lead over the network (`isStrange`), and where Arbor's Windows app is.
 */

export { nearby, webAddress } from "./address";
export { NetError, type NetFail } from "./error";
export { type Ask, type Reply, request } from "./request";
export { isStrange } from "./strange";
export { eventsOf, linesOf, type ServerEvent } from "./streams";
export { windowsApp } from "./windows";
