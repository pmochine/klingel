# Changelog

## 0.1.0 (unreleased)

### Projects and chats

- See which projects need an answer, which are running and which are quiet. Open the right chat in T3 Code. Try the demo with invented projects.
- Choose from 14 languages, three display modes and five color palettes. The page starts with your browser language and system theme.
- Rename projects and groups on the local page or from the command line. Move projects, hide or restore entries and reset names. `klingel edit` opens the configuration in your editor. Folders and chats stay unchanged.
- Use herdr and cmux if you want them. On macOS you can start at login. Tailscale phone access is optional and read-only.
- Add the new K to your home screen. The favicon, maskable icons and light and dark README previews use the same artwork. Reduced motion selects a still picture.

### Folders and disks

- Preview projects known to T3 Code with read-only approval. Combine them with Git folders on several disks. Choose by group or recent activity. Use `--depth`, `--recent`, `--yes` and `--start` to control setup.
- Scans show progress, report missing folders and depth limits, and skip backups. An unsupported T3 project or linked computer no longer blocks the rest of the import.
- Repeating `init` through a symlink keeps existing names and hidden entries. Suggested groups avoid ambiguous names. Interrupted writes cannot block later saves.
- A disconnected drive keeps its last chats in memory. Opening stays disabled until it returns. A stuck probe no longer takes more slots on each refresh. Use `relocate` to correct a changed path or mount point.

### Several machines

- Run Klingel on a laptop with all projects elsewhere, or mix local and remote projects. Use SSH or linked T3 environments. Search by machine or pass `--machine`. A headless Linux server can serve a laptop through an SSH tunnel.
- Open remote chats and drafts by link in their own environment. The computer running Klingel never opens a remote folder. Empty local projects use the desktop opener on Linux.
- Batch SSH reads per machine. Keep the last good results, retry offline computers less often and give remote-only lists time to finish. A batch deadline preserves waiting chats. Reloading stops obsolete work.
- Separate remote warnings from JSON. Setup explains missing commands, SSH paths, duplicate hosts and scan timeouts. SSH handles symlinked roots, remote command settings and unreliable activity dates.
- Recover a lost T3 session or explain how to approve access again. Save changes to `--t3-port` even when there are no new projects. Linked reads work in a terminal alongside the login service.
- Check link targets, keep terminal output on its own lines and handle long machine names safely. The page explains setup problems in all 14 languages.
