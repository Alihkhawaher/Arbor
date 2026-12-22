// Fork: the skills that ship with Arbor, in the extension's own `skills` folder (one folder per skill, each with a
// SKILL.md). They are offered like the user's skills; a skill of the same name in the user's own folders replaces
// Arbor's copy (sdk/packages/shared/src/storage/paths.ts, resolveSkillsConfigSearchPaths).
import * as path from "node:path"
import { setBundledSkillsDirectories } from "@cline/shared/storage"

export const BUNDLED_SKILLS_FOLDER = "skills"

export function bundledSkillsDirectory(extensionPath: string): string {
	return path.join(extensionPath, BUNDLED_SKILLS_FOLDER)
}

export function useBundledSkills(extensionPath: string): void {
	setBundledSkillsDirectories([bundledSkillsDirectory(extensionPath)])
}
