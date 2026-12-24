import { BlockList, isIP } from "node:net";

const own = new BlockList();
// 100.64.0.0/10 is what Tailscale and the like give a computer.
for (const range of ["0.0.0.0/32", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16"]) {
	const [start, bits] = range.split("/");
	own.addSubnet(start, Number(bits), "ipv4");
}
own.addAddress("::", "ipv6");
own.addAddress("::1", "ipv6");
own.addSubnet("fc00::", 7, "ipv6");
own.addSubnet("fe80::", 10, "ipv6");

/**
 * Whether an address leads to this computer or its own network, by its name alone: there a key may travel without https.
 * `new URL` has brought every way to write a number into one form.
 */
export function nearby(address: string): boolean {
	if (!URL.canParse(address)) return false;
	const host = new URL(address).hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
	const kind = isIP(host);
	if (kind) return own.check(host, kind === 4 ? "ipv4" : "ipv6");
	return /^[\w-]+$/.test(host) || /\.(localhost|local|lan|internal|home\.arpa)$/.test(host);
}

/**
 * An address as people type it: without its protocol it is http in their own network, else https. Null when it is none of the web.
 * Whoever sends a key and whoever judges where it may go read an address by this: `new URL` takes the name in `name:8080` for a protocol.
 */
export function webAddress(typed: string): URL | null {
	const text = typed.trim();
	const full = /^\w+:\/\//.test(text) ? text : `${nearby(`http://${text}`) ? "http" : "https"}://${text}`;
	const url = URL.canParse(full) ? new URL(full) : null;
	return url && /^https?:$/.test(url.protocol) ? url : null;
}
