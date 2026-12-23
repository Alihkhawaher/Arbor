import { ARBOR_HOME_DIRECTORY_NAME } from "@cline/shared/storage"
import os from "os"
import * as path from "path"

/**
 * Arbor's folder: CLINE_DIR when it is set, else ~/.arbor (Cline's is ~/.cline).
 * The same rule as the SDK's resolveClineDir().
 */
export function resolveArborDir(): string {
	return process.env.CLINE_DIR?.trim() || path.join(os.homedir(), ARBOR_HOME_DIRECTORY_NAME)
}
