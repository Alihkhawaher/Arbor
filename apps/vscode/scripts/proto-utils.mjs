#!/usr/bin/env node

// Arbor: reads the services straight from the .proto files, in place of the @grpc packages and a descriptor set.
import * as fs from "fs/promises"
import * as path from "path"

const PROTO_DIR = path.resolve("proto")

const typeNameToFQN = new Map()

// Get the fully qualified name for a proto type, e.g. getFqn('StringRequest') returns 'proto.cline.StringRequest'
export function getFqn(name) {
	if (!typeNameToFQN.has(name)) {
		throw Error(`No FQN for ${name}`)
	}
	return typeNameToFQN.get(name)
}

/** Every .proto file under proto/, by its path from there with forward slashes. */
export async function listProtoFiles() {
	const files = await fs.readdir(PROTO_DIR, { recursive: true })
	return files
		.filter((file) => file.endsWith(".proto"))
		.map((file) => file.replaceAll("\\", "/"))
		.sort()
}

/**
 * The services of the packages `cline` and `host`, each as
 * { service: { [rpc]: { requestType, responseType, requestStream, responseStream } } }.
 */
export async function loadServicesFromProtos() {
	const services = { cline: {}, host: {} }
	for (const file of await listProtoFiles()) {
		const text = (await fs.readFile(path.join(PROTO_DIR, file), "utf8"))
			.replace(/\/\*[\s\S]*?\*\//g, "")
			.replace(/\/\/.*$/gm, "")
		const packageName = /^\s*package\s+([\w.]+)\s*;/m.exec(text)?.[1]
		if (!services[packageName]) {
			throw new Error(`${file} is in the package ${packageName}; only cline and host are known.`)
		}
		for (const [, name] of text.matchAll(/^(?:message|enum)\s+(\w+)/gm)) {
			const fqn = `proto.${packageName}.${name}`
			if (typeNameToFQN.has(name) && typeNameToFQN.get(name) !== fqn) {
				throw new Error(`Proto type ${name} redefined (${fqn}).`)
			}
			typeNameToFQN.set(name, fqn)
		}
		for (const [, name, body] of text.matchAll(/^service\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
			const service = {}
			const rpcs = body.matchAll(
				/\brpc\s+(\w+)\s*\(\s*(stream\s+)?([\w.]+)\s*\)\s*returns\s*\(\s*(stream\s+)?([\w.]+)\s*\)/g,
			)
			for (const [, rpc, requestStream, requestType, responseStream, responseType] of rpcs) {
				service[rpc] = {
					requestType: requestType.split(".").pop(),
					responseType: responseType.split(".").pop(),
					requestStream: !!requestStream,
					responseStream: !!responseStream,
				}
			}
			if (Object.keys(service).length !== [...body.matchAll(/\brpc\b/g)].length) {
				throw new Error(`An rpc of ${name} in ${file} can't be read.`)
			}
			services[packageName][name] = { service }
		}
	}
	return { protobusServices: services.cline, hostServices: services.host }
}
