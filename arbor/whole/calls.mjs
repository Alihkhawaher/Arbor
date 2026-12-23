/** Calls as a model writes them: the only place that knows the tools' names and arguments. */

const call = (tool, args) => ({ tool, args })
export const read = (file_path) => call("read_file", { file_path })
export const write = (file_path, content) => call("write_file", { file_path, content })
export const edit = (file_path, old_string, new_string) => call("edit", { file_path, old_string, new_string })
export const remove = (file_path) => call("delete_file", { file_path })
export const search = (pattern) => call("grep_search", { pattern })
export const run = (command) => call("run_shell_command", { command })
export const question = (text, options) => call("ask_user_question", { question: text, options })
export const fetchPage = (url) => call("web_fetch", { url })
export const askSecret = (name, reason) => call("vault_ask", { name, reason })
export const start = (message, more) => call("start_session", { message, ...more })
export const send = (session, message) => call("send_to_session", { session, message })
export const later = (seconds, note) => call("continue_later", { minutes: seconds / 60, note })
export const recall = (words) => call("memory_search", { words })
export const browse = (url) => call("browser_open", { url })
export const act = (args) => call("browser_act", args)
export const picture = (prompt) => call("generate_image", { prompt, model: "made-up-picture" })
export const speech = (text) => call("generate_speech", { text, model: "made-up-voice" })

/** A command that takes so long, in PowerShell and in Bash. */
export const slow = (seconds) => run(`node -e "console.log('begun'); setTimeout(() => console.log('over'), ${seconds * 1000})"`)
