# Changelog

## 0.2.0 (unreleased)

- There is one view now: all projects in their groups, in a fixed order. A folded group shows only the projects where something happens. Groups start folded. **Who’s waiting?**, **All** and the sections by state are gone.
- Projects show **Input**, **Working**, **Done** or **Failed** with the marks and colors of T3 Code. **Done** needs `"t3Projects": true`, which now also reads two dates per chat from T3 Code's local database.
- The sidebar inside T3 Code takes the colors of the current T3 Code theme, such as Ember or your own. It highlights the project of the open chat.
- On a busy Mac, the login service no longer runs at background priority, so its reads finish in time. The page warns only if the list is older than two minutes. Run `klingel service install` again to update the service.
- **Settings** is a word now and opens one page instead of three stacked windows. Edit a name or group in place, hide an entry with one click and find it again under **Hidden**.
- If T3 Code stops answering, a red line says so, with the age of the list and **Retry**. A single project that fails shows **Unreadable**. The exclamation marks are gone.
- Click the bell or the name to fold the T3 Code sidebar, and click the bell again to open it.
- The header stays in place while you scroll.
- A question from a local subagent shows **Input** on its main chat after about 30 seconds. Before, it looked like running work.
- herdr, cmux, **to review** and `open --herdr` are gone. Old configuration files still load. Their `herdr`, `cmux`, `session`, `workspace` and `open` fields have no effect.
- `list --json` no longer contains `opens`, `inHerdr` and `herdr`.
- The K in the T3 Code sidebar stands on the same line as the other letters.
- The README pictures show Klingel inside a T3 Code window.

## 0.1.0 (2027-01-01)

### Projects and chats

- Set `"t3Projects": true` to add new local T3 Code projects to the list automatically. This reads T3 Code's local project table.
- Try the experimental macOS sidebar with `klingel t3-frontend`. Embedding requires `"t3Frontend": true`. Switch back with **View → Restore Bundled Frontend**.
- Hide the sidebar completely with its bell button or **⌥⌘K**. The button then shows how many projects need you. A click on a local project without chats opens it in T3 Code. A long round of T3 reads no longer reports herdr as outdated.
- See which projects need an answer, which are running and which are quiet. A failed chat counts as needing you. Open the right chat in T3 Code. Try the demo with invented projects.
- Fold a group in **All** to see how many projects need you. **Who’s waiting?** names the project and shows how many others share its state.
- Move between visible rows with the up and down arrows. Press Enter to open a row or 1 to 9 to jump to a group.
- Choose from 14 languages, three display modes and five color palettes. The page starts with your browser language and system theme.
- Rename projects and groups on the local page or from the command line. Move projects, hide or restore entries and reset names. `klingel edit` opens the configuration in your editor. Folders and chats stay unchanged.
- Simultaneous name edits return a conflict to the second tab. The editor and window controls recognize the same local address. Proxy readers get links only.
- Open herdr workspaces with or without cmux. The command skips unrelated T3 reads. On macOS you can start at login. Tailscale phone access is optional and read-only.
- Login setup skips folders with the same name as a command and restores the previous login file if loading fails.
- Add the new K to your home screen. The favicon, maskable icons and light and dark README previews use the same artwork. Reduced motion selects a still picture.

### Folders and disks

- Preview projects known to T3 Code with read-only approval. Combine them with Git folders on several disks. Choose by group or recent activity. Use `--depth`, `--recent`, `--yes` and `--start` to control setup.
- Scans show progress, report missing folders and depth limits, and skip backups. An unsupported T3 project or linked computer no longer blocks the rest of the import.
- Repeating `init` through a symlink keeps existing names and hidden entries. Suggested groups avoid ambiguous names. Interrupted writes cannot block later saves.
- A disconnected drive keeps its last chats in memory. A click checks the drive again so you can open a chat as soon as it returns. Slow local reads get a pause before another poll. Folder checks on custom mounts share a limit. Setup keeps responsive symlink checks and warns about paths that timed out. Use `relocate` to correct a changed path or mount point.

### Several machines

- Run Klingel on a laptop with all projects elsewhere, or mix local and remote projects. Use SSH or linked T3 environments. Search by machine or pass `--machine`. A headless Linux server can serve a laptop through an SSH tunnel.
- Open remote chats and drafts by link in their own environment. The computer running Klingel never opens a remote folder. Empty local projects use the desktop opener on Linux.
- Show local results as soon as they are ready. Only an entirely linked selection can prompt for sign-in. Batch SSH reads per machine. Keep the last good results, retry offline computers less often and give remote-only lists time to finish. A batch deadline preserves waiting chats. Stalled reads on SSH and linked computers give healthy projects a turn. Reloading stops obsolete work.
- Healthy machines go first on retries. A batch with no successful reads waits longer before retrying. One unreadable project no longer marks the computer offline or hides other projects. Reads accept up to 1,000 open chats per project.
- Separate remote warnings from JSON and close the batch pipes before starting each remote T3 command. Setup explains missing commands, SSH paths, duplicate hosts and scan timeouts. SSH handles symlinked roots, remote command settings and unreliable activity dates.
- Recover a lost T3 session, retry a temporary failure without signing in again or explain how to renew approval. Save changes to `--t3-port` even when there are no new projects. Linked reads work in a terminal alongside the login service.
- Finish the approval page before closing its connection. A declined sign-in can be retried. Cancellation during sign-in revokes a grant if T3 already issued it.
- Check link targets, keep terminal output on its own lines and handle long machine names safely. The page explains setup problems in all 14 languages.
