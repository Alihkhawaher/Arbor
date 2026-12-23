// Fork: each session's own provider and model, and the icon it is shown with.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { isLocalAddress, providerLook, SessionModels, selectedModel } from "./fork-session-models"

describe("a provider's icon", () => {
	it("tells local servers from the internet", () => {
		for (const local of [
			"http://localhost:1234/v1",
			"http://127.0.0.1:8080",
			"http://192.168.77.77:9999/v1",
			"http://10.77.77.77",
			"http://172.20.1.1",
			"http://gpu-box:8000/v1",
			"http://models.lan/v1",
			"http://[::1]:11434",
		]) {
			expect(isLocalAddress(local), local).toBe(true)
		}
		for (const remote of ["https://openrouter.ai/api/v1", "https://api.example.com", "http://172.32.0.1", "", undefined]) {
			expect(isLocalAddress(remote), String(remote)).toBe(false)
		}
	})

	it("groups providers so OpenRouter, a local server and Claude look different", () => {
		expect(providerLook("anthropic").family).toBe("claude")
		expect(providerLook("claude-code").family).toBe("claude")
		expect(providerLook("openrouter")).toEqual({ family: "openrouter", label: "OpenRouter" })
		// The engine's own name for it, as saved sessions have it.
		expect(providerLook("openai-compatible", { openAiBaseUrl: "http://127.0.0.1:1234/v1" }).family).toBe("local")
		expect(providerLook("lmstudio").family).toBe("local")
		expect(providerLook("ollama").family).toBe("local")
		expect(providerLook("openai", { openAiBaseUrl: "http://192.168.77.78:9999/v1" })).toEqual({
			family: "local",
			label: "OpenAI Compatible, local",
		})
		expect(providerLook("openai", { openAiBaseUrl: "https://api.example.com/v1" }).family).toBe("cloud")
		expect(providerLook("deepseek")).toEqual({ family: "cloud", label: "DeepSeek" })
		expect(providerLook("made-up").label).toBe("Made-up")
		expect(providerLook("omni")).toEqual({ family: "omni", label: "Omni Server" })
	})

	it("has a file for every icon", () => {
		for (const id of ["anthropic", "openrouter", "lmstudio", "openai-native", "gemini", "cline", "omni", "made-up"]) {
			const file = path.join(__dirname, "../../assets/icons/providers", `${providerLook(id).family}.svg`)
			expect(fs.readFileSync(file, "utf8"), id).toContain("<svg")
		}
	})

	it("reads the provider and model of a mode", () => {
		expect(selectedModel({ actModeApiProvider: "openrouter", actModeOpenRouterModelId: "made-up/model" }, "act")).toEqual({
			provider: "openrouter",
			modelId: "made-up/model",
		})
		expect(selectedModel({ planModeApiProvider: "anthropic", planModeApiModelId: "made-up-claude" }, "plan")).toEqual({
			provider: "anthropic",
			modelId: "made-up-claude",
		})
		expect(selectedModel({}, "act")).toEqual({})
	})
})

describe("the models sessions were saved with", () => {
	const dirs: string[] = []
	const fileIn = () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-models-"))
		dirs.push(dir)
		return path.join(dir, "arbor", "session-models.json")
	}
	afterEach(() => {
		for (const dir of dirs.splice(0)) {
			fs.rmSync(dir, { recursive: true, force: true })
		}
	})

	it("keeps each session's own, and another window reads them", () => {
		const file = fileIn()
		const models = new SessionModels(file)
		models.save("task-1", { actModeApiProvider: "openrouter" })
		models.save("task-2", { actModeApiProvider: "anthropic" })
		expect(new SessionModels(file).get("task-1")).toEqual({ actModeApiProvider: "openrouter" })
		expect(new SessionModels(file).get("task-2")).toEqual({ actModeApiProvider: "anthropic" })
		expect(models.get("task-3")).toBeUndefined()
	})

	it("doesn't write when nothing changed or there is nothing to keep", () => {
		const file = fileIn()
		const models = new SessionModels(file)
		models.save("task-1", {})
		expect(fs.existsSync(file)).toBe(false)
		models.save("task-1", { actModeApiProvider: "openrouter" }, 1)
		const written = fs.readFileSync(file, "utf8")
		models.save("task-1", { actModeApiProvider: "openrouter" }, 2)
		expect(fs.readFileSync(file, "utf8")).toBe(written)
	})

	it("starts empty from a broken file", () => {
		const file = fileIn()
		fs.mkdirSync(path.dirname(file), { recursive: true })
		fs.writeFileSync(file, "not json")
		expect(new SessionModels(file).get("task-1")).toBeUndefined()
	})
})
