# Changelog

## 0.1.0 (unreleased)

### Projects and chats

- See which projects need an answer, which are running and which are quiet. Open the right chat in T3 Code. Try the demo with invented projects.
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
- A disconnected drive keeps its last chats in memory. A click checks the drive again so you can open a chat as soon as it returns. Slow local reads get a pause before another poll. A stuck probe no longer takes more slots on each refresh. Use `relocate` to correct a changed path or mount point.

### Several machines

- Run Klingel on a laptop with all projects elsewhere, or mix local and remote projects. Use SSH or linked T3 environments. Search by machine or pass `--machine`. A headless Linux server can serve a laptop through an SSH tunnel.
- Open remote chats and drafts by link in their own environment. The computer running Klingel never opens a remote folder. Empty local projects use the desktop opener on Linux.
- Batch SSH reads per machine. Keep the last good results, retry offline computers less often and give remote-only lists time to finish. A batch deadline preserves waiting chats. Reloading stops obsolete work.
- Healthy machines go first on retries. A batch with no successful reads waits longer before retrying. One unreadable project no longer marks the computer offline or hides other projects. Reads accept up to 1,000 open chats per project.
- Separate remote warnings from JSON. Setup explains missing commands, SSH paths, duplicate hosts and scan timeouts. SSH handles symlinked roots, remote command settings and unreliable activity dates.
- Recover a lost T3 session or explain how to approve access again. Save changes to `--t3-port` even when there are no new projects. Linked reads work in a terminal alongside the login service.
- Finish the approval page before closing its connection. A declined sign-in can be retried. Cancellation during sign-in revokes a grant if T3 already issued it.
- Check link targets, keep terminal output on its own lines and handle long machine names safely. The page explains setup problems in all 14 languages.
