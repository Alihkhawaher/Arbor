// Fork: projects. A project has a name and a working folder; the sessions started in it (and their sub tasks) are
// listed under it in the Sessions view, and every new session in it works in its folder.
import { randomUUID } from "node:crypto"
import { arborFile, isRecord, JsonFile } from "./fork-json-file"

export interface Project {
	id: string
	name: string
	folder: string
	createdMs: number
}

interface ProjectsData {
	projects: Project[]
	/** Which project each session belongs to (session id to project id). */
	members: Record<string, string>
}

function isProject(value: unknown): value is Project {
	return isRecord(value) && typeof value.id === "string" && typeof value.name === "string" && typeof value.folder === "string"
}

function isProjectsData(read: unknown): read is ProjectsData {
	return isRecord(read) && Array.isArray(read.projects) && isRecord(read.members)
}

export class Projects {
	private readonly store: JsonFile<ProjectsData>

	constructor(file: string) {
		this.store = new JsonFile<ProjectsData>(file, () => ({ projects: [], members: {} }), isProjectsData)
	}

	/** Every project, by name. */
	list(): Project[] {
		return this.store
			.read()
			.projects.filter(isProject)
			.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
	}

	get(id: string | undefined): Project | undefined {
		return id ? this.list().find((project) => project.id === id) : undefined
	}

	/** Which project each session belongs to; sessions of a project that is gone belong to none. */
	members(): Map<string, string> {
		const { members } = this.store.read()
		const ids = new Set(this.list().map((project) => project.id))
		return new Map(Object.entries(members).filter(([, projectId]) => typeof projectId === "string" && ids.has(projectId)))
	}

	projectOf(taskId: string): Project | undefined {
		return this.get(this.members().get(taskId))
	}

	create(name: string, folder: string, now = Date.now()): Project {
		const project: Project = { id: randomUUID(), name: name.trim(), folder, createdMs: now }
		this.store.update((data) => ({ ...data, projects: [...data.projects, project] }))
		return project
	}

	rename(id: string, name: string): void {
		this.change(id, (project) => ({ ...project, name: name.trim() }))
	}

	setFolder(id: string, folder: string): void {
		this.change(id, (project) => ({ ...project, folder }))
	}

	/** The project goes; its sessions stay, outside any project. */
	remove(id: string): void {
		this.store.update((data) => ({
			projects: data.projects.filter((project) => project.id !== id),
			members: Object.fromEntries(Object.entries(data.members).filter(([, projectId]) => projectId !== id)),
		}))
	}

	/** Puts a session in a project, or (no project) takes it out. */
	assign(taskId: string, projectId: string | undefined): void {
		this.store.update((data) => {
			const members = { ...data.members }
			if (projectId) {
				members[taskId] = projectId
			} else {
				delete members[taskId]
			}
			return { ...data, members }
		})
	}

	private change(id: string, change: (project: Project) => Project): void {
		this.store.update((data) => ({
			...data,
			projects: data.projects.map((project) => (project.id === id ? change(project) : project)),
		}))
	}
}

let shared: Projects | undefined
export const projects = (): Projects => {
	shared ??= new Projects(arborFile("projects.json"))
	return shared
}
