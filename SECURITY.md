# Security

Please report vulnerabilities privately through GitHub. Open the **Security** tab of this repository and choose **Report a vulnerability**. Do not open a public issue for them.

Only the latest version gets fixes.

## Who can edit names

The server listens on `127.0.0.1`. Only the local page on that port can fetch the editor list or save an edit. The editor includes hidden groups and projects. The ordinary list leaves them out.

Through Tailscale Serve, a request needs both a configured host and an allowed login to read the ordinary list. Even an allowed login cannot fetch the editor list, edit names, change visibility, move projects or open windows on the computer. These limits also apply to requests with proxy headers. Never publish the service with Funnel.

An SSH local port forward (`ssh -L`) is a direct loopback connection to Klingel. Anyone who can reach the forwarded port has local access, including the editor. Bind it to `127.0.0.1` on a trusted laptop. A headless Linux server supplies links for the device viewing the page.

## What an edit can change

An edit changes one display name, group assignment or visibility setting, or a combination of them. The destination must be an existing group. The browser sends IDs from the current configuration. It cannot supply a path, change access rules or run a command. Clearing a name restores the server's suggestion. Folders, T3 projects and chats stay unchanged. Demo edits last only in memory.

The server checks the exact Host and Origin for writes. It requires a JSON POST with a random token issued for this server start. It rejects requests over 1,024 bytes, names over 120 UTF-16 code units, control characters, path separators and extra fields. The editor checks the configuration revision and uses the same private, atomic file replacement as the command line. A stale edit must be reopened.

These browser checks do not protect against programs already running on the computer. Use a single-user machine. Treat local access as permission to read and edit the list.

## Several machines

Only configure machines and SSH aliases you trust. Your local SSH configuration controls identities, jump hosts and connection settings. Klingel stores no keys or passwords. It calls the SSH client directly, with no local shell. A destination must be one host or alias, optionally with a user. Options and shell syntax are rejected.

SSH runs in batch mode with strict host key checking. Klingel disables prompts, agent and X11 forwarding, port forwards, shared control sockets and local commands. Verify the host key yourself before using an alias. The only remote command is `sh -s`. A fixed script on standard input quotes each path as a single word. Remote scans look for Git folders. Status reads run `t3 thread list` once per visible project within a single connection.

Up to four machines are read at once, separately from local projects. SSH has a four-second connection timeout and a 12-second process limit. The script is capped at 1 MiB. Output is capped at 8 MiB per stream and 2 MiB per project. Failed machines retry after 30 seconds, then up to five minutes apart while the page is in use.

Remote data can be wrong or misleading. Klingel checks the response format, confines discovered paths to the requested roots and displays names and titles as text. It retains the last valid results in memory and marks old data. A machine can supply its T3 links, so check which environments you trust in T3 Code. Only matching T3 chat links and drafts with known IDs can open. Remote project IDs cannot open folders on the server.

The page receives machine display names, never the configured SSH destinations or folder paths. A browser cannot add machines, change a project’s machine, choose an SSH command or initiate a scan. An allowed phone user can see the same visible machine names and chat titles as a local reader.
