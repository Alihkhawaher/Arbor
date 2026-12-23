# Arbor

A coding agent for VS Code that runs many sessions side by side, each in a tab of its own, with a model of its own.

- **Sessions and projects.** The side bar lists them all, says which one waits for you, and keeps sub sessions under the
  session that started them. A session goes on when you close its tab.
- **Any model.** Your own server (llama.cpp, LM Studio, Ollama, vLLM), or Claude, OpenAI, Gemini, OpenRouter and others.
- **Sessions that start sessions.** One hands work to another, on another model if you like, and hears back.
- **A browser** that the model uses and you can watch and take over.
- **A memory** of every session that you and the model can search.
- **Connectors** to services and devices, which the model writes and tests itself.
- **A vault** for keys and passwords. The model can use them and never sees them.

Select text in the editor, or files in the explorer, and choose *Add to Message* to hand them to a session.

Everything is kept on your computer, in the folder `.arbor` of your home folder. Nothing about you is counted or sent.

New here? Run *Arbor: Look at the Example* from the command palette.
