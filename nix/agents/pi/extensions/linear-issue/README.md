# `pi-linear-issue` extension

Off by default. Turn it on with `extensions.linearIssue.enable = true;` in the
`pi` wrapper configuration. Cost tracking reads child usage from
`pi-subagents` (`extensions.subagents.enable`).

## Linear issue and cost tracking

Choose **Link a Linear issue** or **Skip** at startup. Search by title or enter
an issue ID or URL. When needed, sign in through the chooser and return to issue
selection. After linking, choose whether to track costs; the default is **Yes**.
Canceling leaves the session unlinked; use `/linear` to retry. Normal model turns, compaction,
and tree summaries are blocked until you link or skip; native `/bug` is not.

Use `/linear link TEAM-123` to link an issue, `/linear skip` to skip, and
`/open-issue` to open the linked issue. A skipped session can be linked later,
including its earlier recorded costs. Once linked, it cannot change issues.

The extension and Pi's Linear MCP server share this login. If the MCP server
started before sign-in, run `/mcp reconnect linear` to make its tools available.
If the browser cannot open, choose **Show sign-in link**. If the callback cannot
reach Pi, choose **Paste redirect URL**. For non-interactive use, sign in first
with `/login linear`. Start with:

```sh
pi --issue TEAM-123 -p "Review this change"
pi --track-cost --issue TEAM-123 -p "Review this change"
pi --no-issue -p "Review this change"
```

Non-interactive cost tracking defaults to off. Put `--no-issue` before `-p`;
otherwise Pi may consume the prompt as a flag value. A saved session retains its
choice, and forks inherit it. Native subagents do not load the association;
when tracking is enabled, their reported costs are attributed to the parent.
`/new` requires a new choice. `--no-session` is unsupported.

In RPC mode, a validation failure sends an error notification and blocks model
turns. Blocked prompts return `handled`, not an RPC error. The client must treat
the notification as failure and close stdin to run shutdown handlers; Pi exits
with status 0.

Associations are stored in `$PI_CODING_AGENT_DIR/linear-issue` (default
`~/.pi/agent/linear-issue`); Pi stores credentials in its `auth.json`. Move
association files with session files and do not open the same session in
multiple Pi processes.

Linking adds the issue description, related issues (including blockers and
duplicates), and comments to the chat without starting a model turn. The copy
is not refreshed automatically. If it fails to load, work can continue; use
`/linear context` to retry.

### Cost tracking

Tracking writes a session table under `### Session costs` at the end of the
issue description. The extension's Linear connection needs write access and
bypasses Pi's tool permission hooks. Updates run at most once per minute and on
session exit or switch. Errors are reported without blocking work.

Use `/linear-cost on` or `/linear-cost off` to change tracking, and
`/linear-cost` to synchronize immediately while enabled. Turning tracking off
can wait for an in-flight write; a timed-out remote write may still complete.
If saving the off choice fails, tracking stops in the current process but the
saved choice is unchanged. Retry before resuming.

Costs are partial USD estimates, not invoices. Missing prices, failed requests,
external model calls, and unavailable child usage can be omitted. The figure
adds pi-subagents child usage to this branch's own usage: assistant turns,
cache warming, compaction and branch summaries. Forks exclude inherited session
entries but can include inherited child usage; child work on abandoned branches
is omitted. Background work finishing after the parent exits may require
resuming it and running `/linear-cost`.

Keep the cost table at the end of the description. Concurrent edits or conflicting
rows can require manual repair. This is wrapper-level tracking, not a billing enforcement
boundary: direct API calls, other Pi installations, and extensions can bypass it.
