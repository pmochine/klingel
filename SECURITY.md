# Security

Please report vulnerabilities privately through GitHub: open the **Security** tab of this repository and choose **Report a vulnerability** (GitHub private vulnerability reporting). Do not open a public issue for them.

Only the latest version gets fixes.

## Who can edit names

The server listens on `127.0.0.1`. Only the local page on that port can fetch the editor list or save an edit. The editor includes hidden groups and projects. The ordinary list leaves them out.

Through Tailscale Serve, a request needs both a configured host and an allowed login to read the ordinary list. Even an allowed login cannot fetch the editor list, edit names, change visibility, move projects or open windows on the computer. These limits also apply to forwarded requests. Never publish the service with Funnel.

## What an edit can change

An edit changes one display name, group assignment or visibility setting, or a combination of them. The destination must be an existing group. The browser sends IDs from the current configuration. It cannot supply a path, change access rules or run a command. Clearing a name restores the server's suggestion. Folders, T3 projects and chats stay unchanged. Demo edits last only in memory.

The server checks the exact Host and Origin for writes. It requires a JSON POST with a random token issued for this server start. It rejects requests over 1,024 bytes, names over 120 UTF-16 code units, control characters, path separators and extra fields. The editor checks the configuration revision and uses the same private, atomic file replacement as the command line. A stale edit must be reopened.

These browser checks do not protect against programs already running on the computer. Use a single-user machine. Treat local access as permission to read and edit the list.
