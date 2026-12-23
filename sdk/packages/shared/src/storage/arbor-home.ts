/**
 * Arbor's own folder in the user's home directory. Cline's is `.cline`: with a
 * folder each, both can run side by side without touching each other's
 * settings, keys, sessions and Hub.
 *
 * Only the folder in the home directory has this name. A project's own
 * `.cline/` folder belongs to the project and keeps its name.
 *
 * Browser-safe: nothing is imported here.
 */
export const ARBOR_HOME_DIRECTORY_NAME = ".arbor";

/** Cline's folder in the home directory, the source of the first-run copy. */
export const CLINE_HOME_DIRECTORY_NAME = ".cline";
