# Security

Please report vulnerabilities privately through GitHub. Open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a public issue for them.

Only the latest version gets fixes.

## Who can edit names

The server listens on `127.0.0.1`. Only the local page on that port can fetch the editor list or save an edit. The editor includes hidden groups and projects. The ordinary list leaves them out.

Through Tailscale Serve, a request needs both a configured host and an allowed login to read the ordinary list. Host names ignore case. Login names must match exactly, including case. Even an allowed login cannot fetch the editor list, edit names, change visibility, move projects or open windows on the computer. These limits also apply to requests with proxy headers. Never publish the service with Funnel.

An SSH local port forward (`ssh -L`) is a direct loopback connection to Klingel. Anyone who can reach the forwarded port has local access, including the editor. Bind it to `127.0.0.1` on a trusted laptop. A headless Linux server supplies links for the device viewing the page.

## What an edit can change

An edit changes one display name, group assignment or visibility setting, or a combination of them. The destination must be an existing group. The browser sends IDs from the current configuration. It cannot supply a path, change access rules or run a command. Clearing a name restores the server's suggestion. Folders, T3 projects and chats stay unchanged. Demo edits last only in memory.

The server checks the exact Host and Origin for writes. It requires a JSON POST with a random token issued for this server start. It rejects requests over 1,024 bytes, names over 120 UTF-16 code units, control characters, path separators and extra fields. The editor checks the configuration revision and uses the same private, atomic file replacement as the command line. A stale edit must be reopened.

These browser checks do not protect against programs already running on the computer. Use a single-user machine. Treat local access as permission to read and edit the list.

## Drives and project discovery

Local scans run in a separate process. They stop after 20,000 folders, 100,000 directory entries or a time limit of 30 seconds per root. The default depth is four, with a maximum of 32. A scan checks Git file dates for recent activity. It reads no file contents. A scan can start at a symlink. It skips nested symlinks. During setup, Klingel resolves saved paths to detect aliases. After three seconds it warns and compares any unanswered paths as written. Aliases for those paths may go undetected.

A separate process checks directories with a 1.5-second timeout. At most one probe runs per recognized mount. Elsewhere the limit is two per parent directory. Up to 16 probes can run in total, including any still waiting for the operating system to let them exit. The server checks a visible local folder again before opening it. The page can ask about a known project ID, never a path. A disconnected drive or machine keeps only the last successful result in memory. Those cached chats cannot be opened through the page.

Use `relocate` in a terminal to change a stored path. The page cannot do this. Check the destination before changing a mount prefix. Klingel cannot verify a disk’s identity if a different disk is mounted at the same path.

## T3 Code approval

Local import and linked environments use the [public T3 MCP interface](https://github.com/pingdotgg/t3code/blob/9384ab0a2108875db4043c17c9e9ed849fda1535/docs/user/outside-agents.md). Klingel takes a local port from `t3 mcp url --json` or `--t3-port`. It dials only `127.0.0.1`. It does not follow redirects or use a public Connect URL. T3 Code handles the connection to each linked machine.

Klingel explains the request in the terminal before sign-in. Choose **Read only**. T3 grants `orchestration:read`, which can inspect projects, threads, models and providers. Klingel rejects any other scope and uses only `t3_project_list`, `t3_environment_links` and `t3_thread_list`. A local import asks only for the project list. Linked reads ask for threads of visible projects by their configured IDs. Klingel never requests messages through this interface, writes to T3 or saves its token. It reads T3's local database only if you set `t3Projects`. It then opens the file read-only and selects the ID, title and folder of each project. To show finished chats as done, it also compares two dates per chat inside the database, the last visit and the end of the last run, and reads only the IDs of matching chats. It never reads titles or messages of chats there.

The [OAuth callback](https://datatracker.ietf.org/doc/html/rfc8252#section-7.3) listens on a temporary loopback port for up to two minutes. It checks the host, state and issuer. The client uses PKCE with S256 and exchanges the one-time code directly with the local T3 server. The page never receives the code or token.

T3 grants access for 30 days. Klingel requests [revocation](https://datatracker.ietf.org/doc/html/rfc7009) after import or on normal exit for linked reads. A crash, forced stop or unavailable T3 server can prevent that. Revoke any leftover grant under **T3 Code → Settings → Sharing & access**. Klingel renews a lost MCP session with the same in-memory grant. If the server is temporarily unavailable, Klingel tries again on the next poll. If T3 rejects the grant or reports the session missing again after renewal, open a fresh foreground page with `klingel --port 0` and approve access again.

The login service, unattended readers and `list --json` never start a sign-in. Interactive `list` and `open` can request a grant for that command alone when all selected projects are linked and the page has no approval.

## Questions from subagents

T3 Code lists a main chat as waiting while its subagents work. For such a local chat, Klingel runs `t3 thread show <id> --messages 0 --json` for up to four subagents per project and poll. It asks for zero messages, reads the number of open requests and the time of the last change, and drops the rest of the reply. It never shows, stores or logs the question. The IDs come from T3 Code's own list and must match a fixed pattern.

## Several machines

Only configure machines and SSH aliases you trust. Your local SSH configuration controls identities, jump hosts and connection settings. Klingel stores no keys or passwords. It calls the SSH client directly, with no local shell. A destination must be one host or alias, optionally with a user. Options and shell syntax are rejected.

SSH runs in batch mode with strict host key checking. Klingel disables prompts, agent and X11 forwarding, port forwards, shared control sockets, local commands and configured remote commands. Verify the host key yourself before using an alias. The only remote command is `sh -s`. A fixed script on standard input quotes each path as a single word. A scan sends the requested roots and saved paths for that same machine, including hidden ones, to compare aliases. It checks for `t3`, looks for Git folders and uses `stat` for activity dates when available. Status reads run `t3 thread list` once per visible project within a single connection. The JSON and diagnostics stay separate.

Up to four machines are read at once, separately from local projects. SSH has a four-second connection timeout. Status batches get 12 seconds. An SSH scan gets 60 seconds and shares the folder and entry limits across its roots. The script is capped at 1 MiB. Output is capped at 8 MiB per stream and 2 MiB per project. If a read hits the time or output limit, only complete replies with the matching project index count. An interrupted project keeps its last state. A read cut short by the byte limit goes first next time. A known stall that times out again goes behind healthy reads. Failed machines retry after 30 seconds, then up to five minutes apart while the page is in use.

Local, SSH and linked reads accept up to 2 MiB and 1,000 open chats per project. Linked reads also share an 8 MiB limit per machine. Klingel rejects an oversized list and keeps any previous result. It never silently drops waiting chats from a list.

Remote data can be wrong or misleading. Klingel checks the response format, confines discovered paths to the requested roots and displays names and titles as text. It retains the last valid results in memory and marks old data. A machine can supply its T3 links, so check which environments you trust in T3 Code. Only matching T3 chat links and drafts with known IDs can open. Remote project IDs cannot open folders on the server.

The page receives machine display names, never the configured SSH destinations or folder paths. A browser cannot add machines, change a project’s machine, choose an SSH command or initiate a scan. An allowed phone user can see the same visible machine names and chat titles as a local reader.
