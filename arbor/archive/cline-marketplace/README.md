# Cline's marketplace (archived)

Archived on 2026-12-23. Each file sits at its old path under this folder; its tests were deleted.

## What it was

The *Customize* page: a catalog fetched from Cline's service with MCP servers, skills and plugins to install, and the
code that installed them. The dashboard had the same page.

## Why it is archived

The catalog is Cline's and mostly for paid services, and an agent can install a tool when it is asked to.

## Where its pieces were

- `sdk/packages/core/src/services/marketplace.ts`: the catalog and the installs.
- `apps/vscode/proto/cline/marketplace.proto`, `src/core/controller/marketplace`,
  `webview-ui/src/components/marketplace`: the extension's page.
- `apps/cline-hub/src/server/marketplace.ts` and the webview's view and helper: the dashboard's page.

## What stayed

Everything installed keeps working, and is managed here:

- MCP servers: *MCP Servers* in the menus of the Sessions view and the chat (add, edit, switch off, delete).
- Rules, workflows, hooks and skills: the button with the scales under the chat's text field.
- Dashboard: the *MCP* page, and the Skills and Plugins lists in its settings.
- `arbor mcp install`, `arbor plugin install` and `arbor skill` in the CLI.

These files are not built: nothing compiles, lints, tests or packages this folder. Their imports point to their old
places and no longer resolve. Commit `077957e6b2` is the last one where all of it works.
