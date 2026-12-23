# Cline leftovers in Arbor

A read-only review of the `fork` branch (2026-12-22). Nothing was changed, built or tested.
Findings were checked by reading the code; where a finding stops short of that, it says so, and section 5 lists
what was not checked. Nothing was run, so "the user sees" means "the code shows". Packaging was checked against the
file list of the last built `.vsix` (162 files, 14 MB). Paths are from the repository root; `vscode/` means `apps/vscode/`, `webview/` means
`apps/vscode/webview-ui/src/`.

Size: small (under an hour), medium (some hours), large (a day or more).
Merge cost: low (a new fork file, or a few marked lines in place), high (many lines of Cline's files).

**Later on 2026-12-23** the owner decided to archive what needs Cline's own service: the account, ClinePass, cloud
sessions, the Marketplace and remote config are in `fork/archive/cline-*`. Findings they settle say "Archived"; the
files those name are there now.

One fact changes several findings. Arbor's build has no PostHog key (`vscode/esbuild.mjs:108`,
`vscode/src/shared/constants.ts:9`), so `isPostHogConfigValid` is false and the feature flags provider is the no-op
one (`vscode/src/services/feature-flags/FeatureFlagsProviderFactory.ts:53`). Good: no telemetry and no flag polling
reach Cline. Bad: every flag stays at its default for ever, and Cline now uses a flag to switch its own retiring
features off. The built `.vsix` agrees: no PostHog project key (`phc_...`) is in its `dist/extension.js` or its
webview bundle.

## 1. Summary: the five most worth fixing

1. **First run opens Cline's onboarding, which pushes a Cline account that is closing.** A fresh install shows
   "How will you use Cline?" under Arbor's logo, with "Absolutely Free" (needs a Cline account) picked first and a
   "Login to Cline" button. Cline's credits and ClinePass end on January 15, 2027, and the switch that hides these
   nudges is a PostHog flag Arbor never reads. Show `ProviderSetupView` (or Arbor's own first page) instead.
2. **"Try ClinePass" leads the home page, and nothing will ever turn it off.** Same cause: `canSignUp` is always
   true in Arbor. A few fork lines in one getter (`FeatureFlagsService.getClineProviderStage`) fix this, finding 1
   and the retirement notice together.
3. **Cline's name where the user expects Arbor, outside the chat.** The update notification ("Cline has been updated
   to v4.1.30"), the lightbulb actions ("Fix with Cline"), the terminal named "Cline", the diff tab "Cline's
   Changes", the About page ("Cline v4.1.30", Cline's Discord, issues and docs). Each is one or two lines, the
   About page one small file.
4. **The `.vsix` ships Cline's walkthrough, logo and unused files.** `walkthrough/step1-5.md` (Cline's text, pictures
   loaded from Cline's storage bucket), Cline's `icon.png`/`icon.svg`, the `cline-bot` icon font, five social icons,
   Storybook's README and five webview config files. All fixable in `.vscodeignore` alone.
   **Done 2026-12-23:** see D1.
5. **GitHub workflows and repository files still act for Cline.** A stale-issue cron, issue and PR automations and
   publish workflows are live in a public fork; the issue template sends people to Cline's Discord; `CODEOWNERS`
   names Cline's owner; `SECURITY.md` and `CODE_OF_CONDUCT.md` give Cline's contacts. Separately, `fork/build.sh:5`
   has a PC name and a local path in it, against the repo's own rule.
   **Done 2026-12-23:** see D3, D4 and X1.

## 2. Findings

### 2.1 Branding and links

**B1. The update notification names Cline.**
Where: `vscode/src/common.ts:115-118`.
What: on a first run or a new version: "Welcome to Cline v4.1.30" / "Cline has been updated to v4.1.30".
Why: it is Arbor that was installed. The version is also Cline's, not Arbor's release number (`arbor-vX.Y.Z-N`).
Fix: say "Arbor", in place. Size small, merge cost low.
**Done 2026-12-23:** "Arbor" in both messages.

**B2. Editor code actions name Cline.**
Where: `vscode/src/extension.ts:325-354`.
What: "Add to Cline", "Explain with Cline", "Improve with Cline", "Fix with Cline" in the lightbulb menu.
Why: the same commands are "Add to Arbor" and so on in `package.json`. The two now disagree.
Fix: four strings in place. Size small, merge cost low.
**Done 2026-12-23:** the four titles say "Arbor", as in `package.json`.

**B3. Other host strings the user sees.**
Where: terminal name "Cline" (`vscode/src/hosts/vscode/terminal/VscodeTerminalRegistry.ts:28`,
`vscode/src/hosts/vscode/hostbridge/workspace/executeCommandInTerminal.ts:16`); diff tab "Original ↔ Cline's
Changes" (`vscode/src/sdk/sdk-diff-edit-coordinator.ts:334`); review comments by "Cline", controller "Cline AI
Review" (`vscode/src/hosts/vscode/review/VscodeCommentReviewController.ts:28,67,112,182,204`); VS Code language
model consent "Cline would like to use..." (`vscode/src/sdk/vscode-lm/vscode-lm-handler.ts:120`); "Please update
Cline and try again" (`vscode/src/sdk/sdk-compaction-coordinator.ts:44`); the too-many-mistakes text
(`vscode/src/sdk/sdk-interaction-coordinator.ts:118`); the telemetry warning
(`vscode/src/services/telemetry/TelemetryService.ts:417`).
Why: these are window chrome and VS Code's own dialogs, not the chat's wording.
Fix: one constant for the product name in a fork file would be cleanest, but that touches each site. Changing the
strings in place is smaller. Size small, merge cost low (about ten one-line edits).
**Done 2026-12-23:** all the strings above, in place; review comments have Arbor's icon instead of Cline's avatar.

**B4. MCP servers see the client as "Cline".**
Where: `vscode/src/services/mcp/McpHub.ts:471`, `vscode/src/services/mcp/McpOAuthManager.ts:114,254`.
What: the MCP client name, and the OAuth client name a server's consent page shows ("Cline wants access").
Why: the user approves access for an app they did not install. A server that lists clients shows Cline.
Fix: "Arbor" in three places. A server that allow-lists clients by name could refuse; none known. Size small,
merge cost low.
**Done 2026-12-23:** "Arbor" in the three places. A server signed in to before keeps the client it registered then.

**B5. The About page is Cline's.**
Where: `webview/components/settings/sections/AboutSection.tsx:25-63`; tab tooltip "About Cline"
(`webview/components/settings/SettingsView.tsx:99`).
What: "Cline v{version}", Cline's description, and links to Cline's X, Discord, subreddit, GitHub, issues, feature
requests, docs and site.
Why: a bug in Arbor would be reported to Cline, whose repository is in maintenance mode (`SECURITY.md:5`).
Fix: rewrite the section body: Arbor, its repository and issues, "based on Cline 4.1.30" with one link, keep
Third-Party Notices. Size small, merge cost low (one small file, rarely changed upstream).
**Done 2026-12-23:** the page is Arbor's. "Based on Cline" has no version number, so it can't go stale.

**B6. The "What's New" dialog is Cline's, and has nothing of Arbor's to show.**
Where: `webview/components/common/WhatsNewModal.tsx:46,60-121`; opened from
`webview/components/chat/chat-view/components/layout/WelcomeSection.tsx:108-114`.
What: "New in v{version}", Cline's five social links, "Please support Cline by starring us on GitHub".
Its items come only from remote welcome banners, and that flag is off (`REMOTE_WELCOME_BANNERS`,
`vscode/src/shared/services/feature-flags/feature-flags.ts:31`), so in Arbor it never opens today.
Why: dead in Arbor. If it ever opened, it would advertise Cline. `refreshOpenRouterModels` on mount is wasted too.
Fix: leave the file; nothing to do unless Arbor wants its own release notes, which could feed the same dialog from
a fork file. Size small, merge cost low.
**Done 2026-12-23:** Cline's social links and the request for stars are out of the dialog.

**B7. Links to Cline's docs from Arbor's pages.**
Where: `docs.cline.bot` in `webview/components/cline-rules/ClineRulesToggleModal.tsx:474,486,610,680`,
`webview/components/settings/sections/TerminalSettingsSection.tsx:179,187`,
`webview/components/chat/auto-approve-menu/AutoApproveModal.tsx:74`, `webview/constants.ts:3-4`,
`webview/components/marketplace/MarketplaceView.tsx:86`, `webview/components/worktrees/WorktreesView.tsx:257,279,300`,
`webview/components/worktrees/CreateWorktreeModal.tsx:135`; Cline's wiki in
`webview/components/chat/ChatRow.tsx:1002` and `webview/components/chat/ErrorRow.tsx:174`.
Why: mostly still right (rules, hooks, MCP and the terminal work as in Cline). Two risks: the pages describe Cline's
UI, and the site may go away with the product. The auto-approve page does not know Arbor's browser, connector,
vault or memory rows.
Fix: keep for now. If Cline's docs go offline, point them at copies under `docs/` in Arbor's repository through
one helper. Size medium, merge cost low to high depending on how many are changed.
**Done 2026-12-23:** the links are gone and the text stands alone. `docs/` was removed too.

**B8. Feature tips mention the quote button Arbor replaced.**
Where: `webview/components/chat/FeatureTip.tsx:32` ("Use the quote button..."); the other tips say "Cline"
(lines 11, 14, 20, 23, 35). The setting's text: `webview/components/settings/sections/FeatureSettingsSection.tsx:57`.
Why: `fork/PLAN.md` says *Reply to a selection* replaced the quote button (`SelectionReply`, `MessagesArea.tsx:225`).
`QuoteButton` is still rendered in the code (`ChatRow.tsx:900,1123`, `CompletionOutputRow.tsx:79`). Whether both
show on a selection was not run.
Fix: reword that tip; add tips for sessions, the browser pane and memory. Size small, merge cost low.
**Done 2026-12-23:** the tip names the *Reply* button; new tips for sessions, the browser pane and memory.

**B9. Small ones.**
- `webview/components/welcome/SuggestedTasks.tsx:17`: "Quick [Wins] with Cline".
- `webview/components/welcome/WorkspaceTrustView.tsx:17`: "Cline automatically loads rules...".
- `webview/components/chat/ChatTextArea.tsx:1727`: mode tooltip "Cline will...".
- `webview/components/settings/sections/FeatureSettingsSection.tsx:47,78`: "Let Cline hand a side task...",
  "parallel Cline tasks".
- `vscode/src/integrations/misc/link-preview.ts:26,97`: link previews are fetched as
  `VSCodeExtension/1.0; +https://cline.bot`.
- `vscode/package.json:29`: keyword `cline` (harmless while Arbor is not on the Marketplace).
Fix: in place when the file is touched anyway. Size small, merge cost low.
**Done 2026-12-23:** all but the keyword, left on purpose.

### 2.2 Onboarding and account

**O1. First run is Cline's onboarding.** (Summary 1.)
Where: `webview/App.tsx:87-89` shows `OnboardingView` when `canSignUp`; the text is in
`webview/components/onboarding/data-steps.ts:18-22,75-80` and `OnboardingView.tsx:636-700`.
What: Arbor's logo over "How will you use Cline?". The choices: "Absolutely Free" (first and default; ends in
"Create my Account" at Cline), "Frontier Model" (also a Cline account), "Run local model", "Bring my own API key",
and "Login to Cline". The local step says "Choose Use with Cline on a model to continue" (`OnboardingView.tsx:697`).
This page shows whenever the recommended-models list is not empty (`OnboardingView.tsx:720-736`,
`useOnboardingModels.ts:60-75`). The list is fetched from Cline's API, and when that fails the SDK gives its built-in
list (`sdk/packages/llms/src/catalog/cline-recommended.generated.ts:4`), so it shows offline too. Only an empty list
falls back to `WelcomeView`, which Arbor already renamed ("Hi, I'm Arbor") but which still says "Sign up for an
account to get started for free" with a "Get Started for Free" button that opens Cline's sign-in
(`webview/components/welcome/WelcomeView.tsx:42-63`).
Why: Arbor is about many providers. Cline is closing these accounts (`CLINE_PROVIDER_END_DATE`,
`sdk/packages/shared/src/cline-provider-stage.ts:75`). The `ArborExample` walkthrough opens at the same time and its
first step sends the user to Settings, so a new user gets two different first pages.
Fix: Cline already has the other page: `ProviderSetupView`, used when sign-up is off. Setting the provider stage
(O2) switches to it with no edit here. Its line "Already have a Cline account?" (`ProviderSetupView.tsx:104`) can
stay, as the sign-in is kept on purpose. Size small, merge cost low.
**Done 2026-12-23:** with O2, a fresh install opens on `ProviderSetupView`.
**Archived 2026-12-23:** `OnboardingView` and `WelcomeView`; `ProviderSetupView` is the only first page.

**O2. `canSignUp` is always true, so Cline's retirement switch never works.** (Summary 2.)
Where: `vscode/src/core/controller/state/getStateToPostToWebview.ts:117` reads the stage from
`featureFlagsService.getClineProviderStage()` (`vscode/src/services/feature-flags/FeatureFlagsService.ts:123`), which
is always undefined without PostHog. `clineProviderCapabilities` (`sdk/packages/shared/src/cline-provider-stage.ts:53-71`)
then allows sign-up, purchase and cloud.
What follows in Arbor: the onboarding (O1); the "Try ClinePass" banner first on the home page
(`WelcomeSection.tsx:269-306`, `webview/hooks/useClinePassPromo.ts:26`); the ClinePass card and hint
(`webview/components/account/ClinePassCard.tsx`, `webview/components/settings/ClinePassHint.tsx`); credit purchase
links (`webview/components/chat/CreditLimitError.tsx:20-21`); and no retirement notice
(`webview/components/common/ClineProviderStageNotice.tsx`) for a user who is on Cline's provider.
Fix: in the getter, `FeatureFlagsService.getClineProviderStage` (line 123): when the flags give nothing, return a
fixed stage. The getter, not the state post, because the host reads it too: `vscode/src/sdk/cline-provider-gate.ts:6,15`
(refuses a Cline provider only at `"removed"`) and `vscode/src/services/cloud/cloudSessionsFeature.ts:24` (no new
cloud tasks at any stage). `"paused"` hides sign-up, promos and purchase and keeps sign-in and the provider.
`"warning"` also shows Cline's end notice to users on its provider, which is the honest choice until January 15,
2027. After that date `"removed"` would hide the provider and refuse its tasks; decide then, as the sign-in is kept
on purpose today. The promo also needs `environment` in the page's state; it is there
(`getStateToPostToWebview.ts:98,136`). Size small, merge cost low.
**Done 2026-12-23:** the getter answers "warning" when no flag gives a stage.
**Archived 2026-12-23:** the stages are gone, with everything they switched. `cline` works with an API key.

**O3. The Account button is Cline's account page.**
Where: `vscode/package.json:193-196,475,677` ("Account" in the Sessions view and chat title menus);
`webview/components/account/AccountView.tsx:87`, `AccountWelcomeView.tsx:41-42` (Cline's terms and privacy links).
Why: kept on purpose (see section 4), but it sits beside History and Customize as if it were Arbor's account.
Fix: title it "Cline Account" in `package.json`. Size small, merge cost low.
**Done 2026-12-23:** the title is "Cline Account".
**Archived 2026-12-23:** the page, its button and its command.

**O4. "Install CLI" installs Cline's CLI.**
Where: `vscode/src/core/controller/state/installClineCli.ts:15` runs `npm install -g cline`;
`vscode/src/utils/cli-detector.ts:20` looks for "Cline CLI Version".
Why: the README says Arbor's CLI is not on npm and its command is `arbor`. Only a banner action reaches this
(`WelcomeSection.tsx:232`), and `BANNER_DATA` is empty (`vscode/src/shared/cline/banner.ts`), so it is dead today.
Fix: none needed; note it if banners are ever used. Size small, merge cost low.

### 2.3 Telemetry and network calls

**T1. Telemetry: inert, but the setting still claims it works.**
Where: `webview/components/settings/sections/GeneralSettingsSection.tsx:45-56` ("Help improve Cline by sending usage
data and error reports", links to Cline's telemetry and privacy pages).
What: with no key, PostHog and error tracking are off (`vscode/src/shared/services/config/posthog-config.ts:40-60`),
and OpenTelemetry is off unless `OTEL_TELEMETRY_ENABLED` is set (`sdk/packages/shared/src/services/telemetry-config.ts:17`).
The checkbox does nothing. The host endpoints stay in the code (`https://data.cline.bot`,
`posthog-config.ts:43`; `sdk/packages/core/src/services/feature-flags/posthog.ts:24`).
Risk: `esbuild.mjs:108-112` and `webview-ui/vite.config.ts:146-147` take `TELEMETRY_SERVICE_API_KEY` from the build
shell. A build with that variable set would send Arbor's usage to Cline's PostHog.
Fix: in `fork/build.sh`, unset `TELEMETRY_SERVICE_API_KEY`, `ERROR_SERVICE_API_KEY` and the `OTEL_*` variables before
building (a fork file). Hide or reword the checkbox ("Arbor sends no usage data"). Size small, merge cost low.
**Done 2026-12-23:** `fork/build.sh` unsets the variables; the checkbox says what it still does (your own collector, and Cline, which shares the setting).

**T2. Calls to `api.cline.bot` that can still happen.**
- Recommended models: `vscode/src/core/controller/models/refreshClineRecommendedModels.ts:65` (the SDK falls back to
  a built-in list). Used by Cline's model picker and the onboarding.
- Banners: `vscode/src/services/banner/BannerService.ts:254,409`. Off: the `REMOTE_BANNERS` flag is false
  (`feature-flags.ts:29`, checked at `BannerService.ts:293`). A dismissal would still post `instance_id` (line 268),
  but only for a banner that came from there.
- Remote config and the account: `vscode/src/core/storage/remote-config/fetch.ts:51`, `vscode/src/sdk/auth-service.ts:311`.
  Signed-in users only. Kept with the sign-in.
- Cloud models: `vscode/src/sdk/SdkController.ts:1063`. Only with cloud sessions, which are off (S2).
- The webview's content policy allows `https://*.posthog.com https://*.cline.bot`
  (`vscode/src/core/webview/WebviewProvider.ts:124`).
How this was traced: a search for `apiBaseUrl`, `appBaseUrl` and `cline.bot` in the extension host and the SDK, not
a run with the network watched. By that search, a user who never signs in to Cline reaches Cline's API through the
recommended-models fetch (the onboarding, O1, and Cline's model picker). It has no flag in front of it: the
`CLINE_RECOMMENDED_MODELS_UPSTREAM` flag is defined (`feature-flags.ts:18,32`) but nothing in `vscode/src` reads it.
Fix: O2 removes the onboarding's call. To be sure of the rest, watch a fresh install's traffic once. Size small.
**Archived 2026-12-23:** the account, remote config and cloud calls. Left: the recommended models (Cline's model
picker) and the banners, which are off and no longer send an account's token.

**T3. Identity headers say Cline, but only to Cline.**
Where: `sdk/packages/llms/src/providers/request-headers.ts:45-50,84-101`.
What: `HTTP-Referer: https://cline.bot`, `X-Title: Cline`, `User-Agent: Cline/<version>` go only to the `cline` and
`cline-pass` providers (`isClineBillingProvider`, line 52). Other providers get no Cline header. The Codex sign-in
uses `originator: "cline"` (line 141; `vscode/src/integrations/openai-codex/oauth.ts:322`), and `opencode-go` gets
`User-Agent: Cline/...` (line 155; `sdk/packages/llms/src/providers/builtins.ts:800`).
Why: correct for Cline's own service. For Codex and OpenCode, Arbor presents itself as Cline; changing it may break
the sign-in, which is registered to that client.
Fix: leave. Listed under "Kept on purpose". Size none.

### 2.4 Tools and system prompt

**P1. Three ways to read a web page.**
Where: Cline's `fetch_web_content` (`sdk/packages/core/src/extensions/tools/definitions.ts:566-615`, on in the
default preset, `presets.ts:29`); Arbor's browser tools (`browser_open`, `browser_read`); and the Exa MCP server the
working tree now adds by default (`vscode/src/sdk/fork-default-mcp.ts:14-25`: `web_search_exa`, `web_fetch_exa`).
A fourth: the Features page has "Web Search" (`FeatureSettingsSection.tsx:224-229`), the provider's own search.
Why: three tool descriptions in every request for one job, and the model must choose. `fetch_web_content` is a plain
HTTP fetch with tags stripped (`executors/web-fetch.ts:55-80`): no JavaScript, no sign-in.
Fix: decide which one is the default reader. Cheapest: keep `fetch_web_content` (no outside service) and have the
browser tools' description say when to prefer the pane; or turn it off in the VS Code host when the Exa server is
present. Either is a description or a flag in fork files. Size small, merge cost low.
**Done 2026-12-23:** `fetch_web_content` says what it can't read, `browser_open` when a fetch tool is quicker. Exa stays as it is.

**P2. The `skills` tool against "skills offered, not loaded".**
Where: `sdk/packages/core/src/extensions/tools/definitions.ts:790` (tool), `presets.ts:32` (on by default).
What: the description is Cline's, with no fork mark (`definitions.ts:780-787`): "When a skill matches the user's
request, invoking this tool is a blocking requirement before any other response... Never mention a skill without
invoking this tool."
Why: Arbor's line is that skills are offered, not loaded. A "blocking requirement" to load one reads the other way.
How Arbor lists skills to the model was not read, so this is a question, not a finding: does that wording still fit?
Fix: if not, soften the two sentences in place. Size small, merge cost low.
**Done 2026-12-23:** a matching skill is loaded before the work it is for; the "blocking requirement" is gone.

**P3. The system prompt itself is thin and mostly neutral.**
Where: `sdk/packages/shared/src/prompt/system/act.ts:2-37`.
What: beyond "You are Cline" (known), it names only `read_files`, `search_codebase`, `run_commands` and `editor`,
which Arbor still has. It says nothing of the browser, web fetch, subagents or memory, so nothing in it is wrong for
Arbor. The fallback prompt also says "You are Cline" (`vscode/src/sdk/cline-session-factory.ts:1072`), as do the
subagent prompts (`sdk/packages/core/src/extensions/tools/team/subagent-prompts.ts`) and the cron runner
(`sdk/packages/core/src/cron/runner/cron-runner.ts`).
Fix: when the opening line is changed, change these with it. Size small, merge cost low.
**Done:** "You are Arbor" was in already (2026-12-23); the cron runner's "Cline Cron" is now "Arbor Cron".

**P4. Old tool names kept only for old chats.**
Where: `browser_action` is still known to the display code (`vscode/src/sdk/fork-tool-display.ts:11`); `web_search`
and `web_fetch` are mapped in `vscode/src/sdk/message-translator.ts:702-703,849` and
`vscode/src/sdk/sdk-tool-policies.ts:32,125`; `report_bug` and `new_task` rows in `ChatRow.tsx:1147-1167`.
Why: not offered to the model in 4.x, but needed to draw saved chats.
Fix: keep. Size none.

### 2.5 Settings and commands

**S1. The Worktrees switch can never be turned on.**
Where: `webview/components/settings/sections/FeatureSettingsSection.tsx:75-81`;
`vscode/src/core/controller/state/getStateToPostToWebview.ts:170-173` (`featureFlag:
featureFlagsService.getWorktreesEnabled()`); default false (`feature-flags.ts:28`).
Why: the feature needs a PostHog flag that Arbor never gets. The home page still asks for the worktree list on every
mount (`WelcomeSection.tsx:69-80`). Arbor's own answer to parallel work is sessions with their own folders.
Fix: decide. To drop it: hide the row (one line). To keep it: `featureFlag: true` in a fork line, as Cline did for
multi-root at line 168. Size small, merge cost low.
**Done 2026-12-23:** dropped. The row was already hidden by the flag; the home page no longer asks for the worktree list.

**S2. Cloud sessions: a setting with no service behind it.**
Where: `FeatureSettingsSection.tsx:232` ("Run Cline on your GitHub repositories in secure cloud sandboxes...");
flag `CLOUD_SESSIONS` default false (`feature-flags.ts:35`); `vscode/src/sdk/SdkController.ts:3796`.
Why: off for good in Arbor, and Cline's cloud is ending. The code is large (`sdk-cloud-session-coordinator.ts`,
`cloud-session-host.ts`, `services/cloud/`, `webview/components/cloud/`) and is bundled.
The row is hidden while the flag is off (`isVisible={!!cloudSessionsAvailable}`, line 234), so nothing shows.
Fix: none; leave the code (removing it would cost every merge). Size none.
**Archived 2026-12-23:** `fork/archive/cline-cloud`.

**S3. "Open Walkthrough" opens Cline's walkthrough.**
Where: `vscode/package.json:270-273`; `vscode/src/extension.ts:527-531`;
`vscode/src/core/controller/ui/openWalkthrough.ts:17`.
Why: part of the known `ClineWalkthrough` item. When that walkthrough goes, these two lines must point at
`ArborExample`, or the command does nothing.
Fix: change the id in both, or route both through `fork-example.ts`. Size small, merge cost low.
**Done before:** both open `ArborExample`.

**S4. Other settings worth one look.**
- Remote config section (`webview/components/settings/sections/RemoteConfigSection.tsx:306`, link to Cline's
  dashboard): organizations of Cline's enterprise product only.
- Feature Tips (B8).
- Dev commands `arbor.dev.createTestTasks` and `arbor.dev.expireMcpOAuthTokens` (`vscode/package.json:203-212`)
  carry a `when` key on the command entry itself and have no `commandPalette` entry. Whether they show in the
  palette of a normal install was not checked.
Fix: hide the remote config section unless signed in to an organization. Size small, merge cost low.
**Done 2026-12-23:** the dev commands show in the palette only in dev mode. The remote config section was already hidden for all but an organization's admins (`SettingsView.tsx:93`).
**Archived 2026-12-23:** remote config, `fork/archive/cline-remote-config`.

### 2.6 Docs and packaging

**D1. Files in the `.vsix` that Arbor does not need.** (Summary 4.)
From the built package's file list:
- `walkthrough/step1.md` to `step5.md`: Cline's walkthrough (known). Each loads a picture from
  `storage.googleapis.com/cline_public_images`, so opening it also calls out.
- `assets/icons/icon.png`, `icon.svg`: Cline's logo. Not referenced by `package.json` or the code.
- `assets/icons/cline-bot.svg`, `.ttf`, `.woff`: Cline's icon font. Not referenced.
- `assets/icons/social/*.svg` (5): not referenced; the webview has its own icon components.
- `webview-ui/.storybook/README.md`, `webview-ui/tsconfig.json`, `tsconfig.app.json`, `tsconfig.node.json`,
  `tailwind.config.mjs`, `components.json`: build inputs. `.vscodeignore:74-81` lists webview files one by one and
  misses these.
- `skills-lock.json`: names Cline's `cline-sdk` skill, which is not shipped.
- `readme.md`: 0 bytes (known).
Why: `.vscodeignore:95` re-includes all of `assets/icons/**`. Small in bytes (about 45 KB), but it is Cline's logo
and name inside Arbor's package, which CLAUDE.md says are not Arbor's to use.
Fix: for the icons, narrow the re-include in place: `!assets/icons/**` (line 95) becomes `!assets/icons/arbor*` and
`!assets/icons/providers/**`. Adding ignore lines after it will probably not work: as far as I know vsce lets a `!`
line win whatever the order, but vsce is not installed in the repository, so this was not checked; `vsce ls` shows
the result. For the rest, add lines at the end: `walkthrough/step*.md` (once the walkthrough is gone),
`webview-ui/.storybook/**`, `webview-ui/*.json`, `webview-ui/*.mjs`, `skills-lock.json`. Size small, merge cost low.
**Done 2026-12-23:** in `.vscodeignore`: 156 files listed by `vsce ls` before, 139 after. The icons are left out first, then Arbor's and the providers' named with `!`.
Storybook was removed 2026-12-23.

**D2. The package is 14 MB, mostly Cline's.**
`dist/extension.js` is 26 MB unpacked, the webview 10.7 MB, the plugin runtime about 25 MB (95 files, including the
Hub daemon and `feature-flags/posthog.js`), `THIRD_PARTY_NOTICES.txt` 3.2 MB.
Why: nothing here is wrong; it is what Cline ships. The PostHog, OpenTelemetry (16 packages in
`vscode/package.json:966-982`) and cloud code is bundled and never runs.
Fix: none worth its merge cost. Size large, merge cost high.

**D3. GitHub workflows act for Cline in a public fork.** (Summary 5.)
Where: `.github/workflows/` (17 files). Run by themselves: `repo-stale-issues.yml` (daily cron),
`repo-label-issues.yml` (on issues), `repo-delete-agent-promo-comments.yml` (on comments),
`repo-strip-agent-badges.yml` and `ext-jb-test-integration.yml` (`pull_request_target`). `ext-vscode-test-e2e.yml` runs on any pull request; the other test workflows on `main` or pull requests to it, so
not on pushes to `fork`. The publish workflows are manual and need Cline's secrets.
Also: `.github/CODEOWNERS` names Cline's owner for `/.github/` and `/README.md`;
`.github/ISSUE_TEMPLATE/config.yml` sends people to Cline's feature requests and Discord, with blank issues off;
`.github/dependabot.yml` would open dependency PRs.
Why: none test or publish Arbor. Some close or relabel Arbor's issues by Cline's rules, if Actions are on.
Fix: turn Actions off for the repository, or delete the workflows on `fork` (deleted files merge cleanly until
Cline edits one; then it is a one-key conflict). Replace `CODEOWNERS` and the issue template config.
Size small, merge cost low.
**Done 2026-12-23:** the workflows, `CODEOWNERS` and `dependabot.yml` are deleted; the issue form, its links and the pull request template are Arbor's. If a Cline merge changes a deleted file, keep it deleted (`git rm`).

**D4. Repository documents speak for Cline.**
Where: `SECURITY.md` (Cline's status and reporting), `CODE_OF_CONDUCT.md:58` (Cline's contact address),
`CONTRIBUTING.md`, `CHANGELOG.md` (Cline's releases; nothing of Arbor's), `docs/` (173 files, 27 MB, Cline's docs
site, including `enterprise-solutions`, `kanban`, `hubspot.js`), `vscode/README.marketplace.md` (Cline's Marketplace
text), the lower half of `README.md` (lines 147-393: Cline's README, with `npm install @cline/sdk`, `cline` commands
and Cline's careers page).
Why: a visitor reads who to report a vulnerability to, and it is not the fork. `docs/` is not built or shipped.
Fix: a short note at the top of `SECURITY.md` and `CONTRIBUTING.md` ("This is Arbor, a fork; report to this
repository"), in place. Keep `CHANGELOG.md` as Cline's and keep Arbor's notes in `fork/releases/`. Leave `docs/`
alone: deleting 173 files invites conflicts for no gain. Size small, merge cost low.
**Done 2026-12-23:** notes at the top of `SECURITY.md` and `CONTRIBUTING.md`; `CODE_OF_CONDUCT.md` points to this repository.
**Removed 2026-12-23:** `docs/` and `vscode/README.marketplace.md`.

**D5. Parts of the monorepo Arbor does not build.**
Where: `apps/examples` (797 files, Cline's desktop app and samples), `apps/vscode-rollout`, `evals/`,
`vscode/standalone`, `vscode/testing-platform`, `vscode/src/services/lg-cns-integration` (a webhook integration for
one Cline customer).
Why: unused by `fork/build.sh`, but not shipped. `lg-cns-integration` is bundled into `extension.js`.
Fix: leave. Size none.
**Removed 2026-12-23:** `apps/examples`, `apps/vscode-rollout` and `evals/`.
**Done 2026-12-23, in part:** `vscode/standalone` and `vscode/testing-platform` are gone, with the host they were for
(`fork/PLAN.md`, "No JetBrains host").

### 2.7 Other

**X1. Personal data in a tracked file.**
Where: `fork/build.sh:5`.
What: a comment names the owner's PC and a local drive path.
Why: `CLAUDE.md` forbids PC names and local paths in this public repository. Not a Cline leftover, but found on the
way. It is in the history already.
Fix: reword the comment ("run it from the folder's real path, not through a junction"). Size small.
**Done before:** the comment no longer names them (still in the history).

**X2. Bundled skills for tools most users lack.**
Where: `vscode/skills/devbox-vms/SKILL.md`, `vscode/skills/windows-sandbox/SKILL.md` (Arbor's own, shipped in the
`.vsix`).
Why: not Cline's. `devbox-vms` describes MCP tools of a separate program; without it the skill is offered and leads
nowhere. Nothing personal was found in either.
Fix: offer `devbox-vms` only when its MCP server is set up, or move it out of the bundle. Size small.

**X3. Arbor's files live in folders named for Cline.**
Where: `~/Documents/Cline/{Rules,Workflows,MCP,Hooks}` (`vscode/src/core/storage/disk.ts:58-95`), worktrees in
`Documents/Cline/Worktrees` (`vscode/src/core/controller/worktree/getWorktreeDefaults.ts:43`), `.clinerules`.
Why: these are the user's documents, and both programs read them. Listed under "Kept on purpose".

## 3. Known

- Cline's own `spawn_agent` and `team_*` tools overlap Arbor's `start_session`; they will be off by default.
- The system prompt still opens "You are Cline" (`sdk/packages/shared/src/prompt/system/act.ts:2`, and P3);
  `package.json` still has the `ClineWalkthrough` walkthrough (`vscode/package.json:100-148`, with S3 and D1).
- `vscode/README.md` is empty, so the `.vsix` ships a 0-byte readme. Cline swaps in `README.marketplace.md` at
  publish (`vscode/scripts/marketplace-readme.mjs`); `fork/build.sh` does not. Note for the fix:
  `README.marketplace.md` is Cline's Marketplace text, so Arbor needs its own source, not that swap.
  **Removed 2026-12-23:** `README.marketplace.md` and its script.

## 4. Kept on purpose

- **The `cline` provider**, with an API key, and its service's address in `vscode/src/config.ts`. The sign-in, the
  `cline-pass` provider, the account pages and Cline's logos were kept at first and archived later (2026-12-23).
- **The names** `~/Documents/Cline/...`, `.clinerules`, the `fix-cline-*` settings files and the
  `@cline/*` packages. Renaming any would split Arbor from the user's rules and projects, or from every future
  merge. The data folder and the Hub are Arbor's own (`fork/PLAN.md`, "Arbor's own folder").
  `.clineignore` is now `.arborignore`; the old name still counts.
- **The chat's wording** "Cline wants to...", "Cline has a question" (`webview/components/chat/ChatRow.tsx:320-718`,
  about 25 lines). Many lines of a file Cline edits often: high merge cost for little gain.
- **Cline's headers to Cline's own providers**, and the Codex sign-in as `originator: "cline"` (T3). They identify
  the client Cline registered.
- **Cline's plugin source** `https://github.com/cline/plugins.git`
  (`vscode/src/core/controller/marketplace/marketplace-helpers.ts:52`). The plugins are Cline's and work in Arbor.
- **Old tool names in the display code** (`browser_action`, `web_search`, `report_bug`, P4): saved chats need them.
- **`UrlContentFetcher` and the browser settings**: `fork/PLAN.md` says they stay, for `@url` mentions.
- **`LICENSE`, `THIRD_PARTY_NOTICES.txt`, "Apache 2.0 © Cline Bot Inc."** and the line "Based on Cline" in
  `package.json`: required by the licence.
- **Cline's `CHANGELOG.md`, `docs/`, `apps/examples`, `evals/`**: not shipped; deleting them only adds merge work.
  `docs/`, `apps/examples` and `evals/` were removed all the same (2026-12-23).
- **Internal names**: `ClineMessage`, `ClineEnv`, `clineVersion`, log lines `[Cline]`, proto packages `cline.*`.
  Not seen by users.

## 5. Not checked

- Whether the remote-config section is hidden for a user with no organization (not read to the end).
- How Arbor lists skills to the model, so whether the `skills` tool's wording still fits (P2).
- Whether Cline's quote button and Arbor's *Reply* both show on a selection (B8).
- Whether the two dev commands show in the palette (S4).
- How vsce orders `!` lines in `.vscodeignore` (D1).
- Network traffic of a fresh install (T2): traced by search only.
- `apps/cli` (Arbor's CLI) and `apps/cline-hub`: this review covered the VS Code extension and the SDK.
- Nothing was run; the `.vsix` list is from the last build present, which may be older than the working tree.
