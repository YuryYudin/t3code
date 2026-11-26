# Working with threads

## Start a thread

Choose **New thread** and a project. On web or desktop, Shift-click to use the current project. Mobile reuses the last project unless you turn off **Settings → General → Use last project**.

Threads in one checkout share files and a branch. Choose **New worktree** for isolation, or **New thread in this worktree** in the branch toolbar to share one. On web and desktop, Shift-click several models in a new Git thread to give each the same prompt in its own worktree.

Press `Cmd/Ctrl+Enter` to send and open another draft or, from an idle thread, advance to the next thread. Add Shift if that's already your send shortcut.

### Start without a project

Pick **No project** (`mod+alt+n` on web or desktop). **Turn into project** keeps the scratch folder in place. Use [Git actions](./source-control.md#show-git-actions) → **Initialize Git** for version control. Deleting the thread leaves its folder under `~/.t3/scratch`. Scratch threads aren't available inside a Git-managed T3 data directory.

## Move or repair a thread

Choose **Move to project…** on an idle thread. The conversation, its side chats and [subagents](./subagents.md), and its link follow you. Files stay behind. A side chat or subagent that is still working, or a subagent with its own worktree, blocks the move. [Moving between machines](./remote-access.md#continue-a-thread-on-another-machine) can transfer files too.

For a missing workspace, restore it and choose **Check again**, **Choose folder** for a worktree, or **Continue without project** for an empty folder. **Change project folder** affects every thread using that project folder.

## Find and organize work

- Search by title, branch, PR, project or message with `Cmd/Ctrl+K` or mobile thread search. Quote an exact phrase. Missing results? On web or desktop check **Projects → All environments** beside Search. Drag the left window edge to restore a hidden sidebar.
- **Copy reference** prefers the PR. Use **Copy link** (**Copy thread** on mobile) for the conversation or **Copy other → Thread ID** for scripts.
- Pin or drag threads to reorder them. On mobile use **Arrange threads**. **Settings → General → Working section** moves busy threads out of Active until they finish or need you. **Boring sidebar (group by project)** disables this and manual thread ordering.
- Enable **Settings → Labs → Thread groups** on each machine. From the thread menu choose **Add to group**, **Move to group** or **Remove from group** (long-press → **More** on mobile). Use the group menu to start a thread, edit or ungroup. Reopen a settled member to find a fully settled group. Joining an entirely snoozed group can snooze the new member too.

## Organize projects into collections

Collections let you separate groups of projects such as company, client, and
personal work without changing the thread list into a folder tree. Each project
belongs to at most one collection, and selecting a collection filters the existing
flat thread list. Select **All projects** to see everything or **Unfiled** to see
projects that do not belong to a collection. On web and desktop, expand **All
environments** in the same selector to filter by machine.

Use the add menu beside the project selector to choose **New collection**. Give
the collection a name and either an icon and color or an emoji. Open
**Manage collections** to create, edit, or delete collections and to move projects.
Deleting a collection moves its projects to **Unfiled**; it does not delete any
projects or threads.

On web and desktop, drag a project onto a collection or use its **Move** action.
Keyboard and mobile users can use the same explicit Move action. Moving a
repository-backed project moves all of its workspaces and checkouts together,
even if the sidebar is using a different project-grouping mode. A workspace that
is not associated with a repository remains independent. Choose **Remove from
collection** to return the whole project family to **Unfiled**.

Collection order follows the current project sort instead of having a separate
manual order. A populated collection is ranked by its highest-ranked project;
empty collections follow alphabetically. **All projects** stays first and
**Unfiled** stays last.

The add menu keeps project and thread creation separate: **New project** opens
the Add project flow, while **New task** starts a thread in the current project.

Collection names, styles, and assignments synchronize through connected
environments that support collections. When capable environments disagree, the
app shows which environment supplies the displayed layout; choose **Use this
layout everywhere** to reconcile the others. Offline environments are compared
when they reconnect, and older servers are skipped. If only older servers are
connected, existing projects and threads remain available but collection
management is read-only until a capable environment connects.

The selected filter is device-local. For example, a Mac can reopen on **Work**
while a phone reopens on **Personal** without either selection changing the
other device. On web and desktop, notifications cover only the threads the
filter shows.

### One window per collection

On desktop, each app window keeps its own collection filter, so you can keep a
**Work** window on one desktop and a **Personal** window on another. Choose
**File → New Window** (or **New window** from the command palette) to open
another window with the current filter, or use the new-window action beside a
collection in the project selector to open that collection directly. Windows
reopen with their filters and positions the next time the app starts; a window
you closed before quitting is not restored. Projects, threads, and settings are
shared by every window. When several windows show a thread, only the one you
used last tells you about it. With **Keep running in tray** on, closing the last
window hides it in the tray; closing any other window closes it.

## Settle, snooze, and archive

Use the thread menu. On web and desktop, `mod+z` undoes a change while the notice is visible.

- **Snooze** until a preset time, **Custom…** or **Indefinitely**. Work continues. Input requests, errors and messages can wake it early. Expand **Snoozed** in the sidebar and choose **Wake thread**. Edit presets in **Settings → Threads → Snooze options**.
- **Settle** keeps the thread searchable. Reopen from **Settled** or send a message. Idle terminals close and [settle actions](./t3-json.md) can run. Check [worktree cleanup](./project-settings.md#storage-cleanup) before leaving uncommitted work.
- **Archive** removes it from search and blocks messages, including scheduled tasks. Restore in **Settings → Archive**.

On web and desktop, drag from **Settle**, **Un-settle** or **Wake** across several rows. Press `Esc` to cancel.

![Dragging down from one thread's Settle button selects the threads below it; releasing settles all of them and the Settled count goes up](./images/drag-to-settle.webp)

## Link a pull request

Open PRs matching the branch link automatically. Right-click a PR link on web or desktop to link or unlink it. By default, seven idle days or a merged or closed PR can settle a thread. Other open linked PRs prevent PR-based settlement. Active work and pending input block automatic settlement.

Change the rules in **Settings → Threads** or choose the thread title → **Auto-settle behavior → Never**. See [PR watching](./source-control.md#linked-pull-requests-and-watching).

## Resume after a usage limit

Choose **Resume** in an empty composer after reset. If the provider gives a reset time, choose **Resume at reset** or **Snooze until reset**. Set defaults in **Settings → Threads**. A thread set to resume continues early once its usage readings show the used-up limit clearing. Choose **Cancel auto-resume** to stop retries.

- **Delegated work** can wait up to five minutes for a known quota reset. For longer waits, the parent receives the limit and reset time. Settling or archiving the parent prevents automatic retries of its local subagents. A **Resume at reset** choice on the child still applies. Cancel a task you’ve replaced so it stays stopped.
- **Workflow steps** follow the workflow’s retry policy. You can still choose **Resume at reset** on a specific step.

## Side chats

On web or desktop send `/side <question>` or `/btw <question>`, or select reply text and choose **Ask in side chat**. The side chat shares the parent's folder, permissions and starting context. Find it under **Side chats** in thread details or above the mobile composer. Choose **Add to chat** to bring back results. Deleting or archiving the parent also affects its side chats.

![The right panel, highlighted, open beside a thread. Its + button opens a new tab: Browser, Terminal, Files, Diff, Pull request, Linked items, Device, or Side chat](./images/right-panel.webp)

Side chats and [subagents](./subagents.md) open beside the thread. Cmd/Ctrl-click to open in the main view. Change the default in **Settings → Chat**. For a separate desktop window enable **Settings → Labs → Thread pop-out windows** and choose **Pop out into window** from the thread menu.
