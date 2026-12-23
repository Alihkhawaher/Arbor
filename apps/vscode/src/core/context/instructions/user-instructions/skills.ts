import { getSkillsDirectoriesForScan } from "@core/storage/skill-directories"
import type { SkillContent, SkillMetadata } from "@shared/skills"
import { fileExistsAtPath, isDirectory } from "@utils/fs"
import * as fs from "fs/promises"
import * as path from "path"
import { Logger } from "@/shared/services/Logger"
import { hasRequestedEnabledState, parseYamlFrontmatter, updateUserInstructionMarkdownDisabledState } from "./frontmatter"

/**
 * Update the `disabled` frontmatter flag of a SKILL.md document.
 *
 * The SDK (which builds the model's skill list and the `skills` tool) reads a
 * skill's enabled state from the SKILL.md frontmatter `disabled` field, not from
 * the extension's UI toggle state. Toggling a skill in the VS Code sidebar must
 * therefore also write this flag so the change is reflected for the model
 * (ENG-1995). Rules and skills share one editor; see
 * updateUserInstructionMarkdownDisabledState for what it changes and what it
 * refuses to edit.
 */
export function updateSkillMarkdownDisabledState(content: string, enabled: boolean): string {
	return updateUserInstructionMarkdownDisabledState(content, enabled, "skill")
}

/**
 * Persist a skill's enabled/disabled state to its SKILL.md frontmatter on disk.
 */
export async function setSkillDisabledInFrontmatter(skillMdPath: string, enabled: boolean): Promise<boolean> {
	if (!skillMdPath) {
		return false
	}
	try {
		const content = await fs.readFile(skillMdPath, "utf-8")
		const updated = updateSkillMarkdownDisabledState(content, enabled)
		if (!hasRequestedEnabledState(updated, enabled, "skill")) {
			Logger.warn(`Skill frontmatter at ${skillMdPath} could not be updated; leaving the document untouched`)
			return false
		}
		if (updated !== content) {
			await fs.writeFile(skillMdPath, updated)
		}
		return true
	} catch (error) {
		Logger.warn(`Failed to update skill frontmatter at ${skillMdPath}:`, error)
		return false
	}
}

/** Parse YAML frontmatter from markdown content (shared helper). */
function parseFrontmatter(fileContent: string): { data: Record<string, unknown>; content: string } {
	const result = parseYamlFrontmatter(fileContent)
	if (result.parseError) {
		Logger.warn("Failed to parse YAML frontmatter:", result.parseError)
	}
	return { data: result.data, content: result.body }
}

/**
 * Scan a directory for skill subdirectories containing SKILL.md files.
 */
async function scanSkillsDirectory(dirPath: string, source: "global" | "project"): Promise<SkillMetadata[]> {
	const skills: SkillMetadata[] = []

	if (!(await fileExistsAtPath(dirPath)) || !(await isDirectory(dirPath))) {
		return skills
	}

	try {
		const entries = await fs.readdir(dirPath)

		for (const entryName of entries) {
			const entryPath = path.join(dirPath, entryName)
			const stats = await fs.stat(entryPath).catch(() => null)
			if (!stats?.isDirectory()) continue

			const skill = await loadSkillMetadata(entryPath, source, entryName)
			if (skill) {
				skills.push(skill)
			}
		}
	} catch (error: unknown) {
		if (error instanceof Error && "code" in error && (error as NodeJS.ErrnoException).code === "EACCES") {
			Logger.warn(`Permission denied reading skills directory: ${dirPath}`)
		}
	}

	return skills
}

/**
 * Load skill metadata from a skill directory.
 */
async function loadSkillMetadata(
	skillDir: string,
	source: "global" | "project",
	skillName: string,
): Promise<SkillMetadata | null> {
	const skillMdPath = path.join(skillDir, "SKILL.md")
	if (!(await fileExistsAtPath(skillMdPath))) return null

	try {
		const fileContent = await fs.readFile(skillMdPath, "utf-8")
		const { data: frontmatter } = parseFrontmatter(fileContent)

		// Validate required fields
		if (!frontmatter.name || typeof frontmatter.name !== "string") {
			Logger.warn(`Skill at ${skillDir} missing required 'name' field`)
			return null
		}
		if (!frontmatter.description || typeof frontmatter.description !== "string") {
			Logger.warn(`Skill at ${skillDir} missing required 'description' field`)
			return null
		}

		// Name must match directory name per spec
		if (frontmatter.name !== skillName) {
			Logger.warn(`Skill name "${frontmatter.name}" doesn't match directory "${skillName}"`)
			return null
		}

		return {
			name: skillName,
			description: frontmatter.description,
			path: skillMdPath,
			source,
		}
	} catch (error) {
		Logger.warn(`Failed to load skill at ${skillDir}:`, error)
		return null
	}
}

/**
 * Discover all skills from project and global (~/.arbor/skills) directories.
 *
 * Precedence (highest wins on name collision via getAvailableSkills):
 *   global (user personal) > project (workspace)
 *
 * This is achieved by the array order + getAvailableSkills iterating in reverse (last wins):
 *   [project..., global...]
 */
export async function discoverSkills(cwd: string): Promise<SkillMetadata[]> {
	const projectSkills: SkillMetadata[] = []
	const globalSkills: SkillMetadata[] = []

	for (const dir of getSkillsDirectoriesForScan(cwd)) {
		const dirSkills = await scanSkillsDirectory(dir.path, dir.source)
		if (dir.source === "project") {
			projectSkills.push(...dirSkills)
		} else {
			globalSkills.push(...dirSkills)
		}
	}

	return [...projectSkills, ...globalSkills]
}

/**
 * Get available skills with override resolution (global > project).
 */
export function getAvailableSkills(skills: SkillMetadata[]): SkillMetadata[] {
	const seen = new Set<string>()
	const result: SkillMetadata[] = []

	// Iterate backwards: global skills (added last) are seen first and take precedence
	for (let i = skills.length - 1; i >= 0; i--) {
		const skill = skills[i]
		if (!seen.has(skill.name)) {
			seen.add(skill.name)
			result.unshift(skill)
		}
	}

	return result
}

/**
 * Get full skill content including instructions.
 */
export async function getSkillContent(skillName: string, availableSkills: SkillMetadata[]): Promise<SkillContent | null> {
	const skill = availableSkills.find((s) => s.name === skillName)
	if (!skill) return null

	try {
		const fileContent = await fs.readFile(skill.path, "utf-8")
		const { content: body } = parseFrontmatter(fileContent)

		return {
			...skill,
			instructions: body.trim(),
		}
	} catch {
		return null
	}
}
