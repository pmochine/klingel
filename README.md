<p align="center">
  <img src="docs/images/banner.webp" width="100%" alt="A brass doorbell panel at a Berlin apartment door. Two bells glow red, and a white glove points at one of them.">
</p>

<h1 align="center">Klingel</h1>

<p align="center">
  <em>(KLING-el), German for doorbell.</em>
</p>

<p align="center">
  <strong>Every project has a name on the door.</strong><br>
  Just ring.
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#several-machines">Several machines</a> ·
  <a href="#where-the-names-come-from">Names</a> ·
  <a href="#languages-and-themes">Languages and themes</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="#issues">Issues</a>
</p>

---

All your T3 Code projects in groups, next to your chats. A folded group shows only the projects where something happens. Open it to find the quiet ones in their usual place, even after weeks.

Each project shows its state with the words of T3 Code: **Input**, **Working**, **Done** or **Failed**. Inside T3 Code, the sidebar also takes the colors of your theme. Klingel brings projects from one computer or many to a single list.

Keep everything on one always-on computer and run Klingel on your laptop. Use a linked T3 environment or SSH. Tailscale is optional and only used for the phone setup below.

Unofficial. Not affiliated with or endorsed by T3 Tools, Inc.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/klingel-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/klingel-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/klingel-dark.gif">
  <img src="docs/images/klingel-light.gif" width="100%" alt="The Klingel sidebar inside a T3 Code window, with invented projects. 13 projects sit in four groups. The groups are folded and show only projects with the state Input, Working or Done. Online shop shows Input. A click on it opens the Weekend discount chat. After the reply it shows Working, and every project stays in its place. The sidebar folds into a bell, and the bell shows that another project needs you. A click opens the group Travel, and a click on its quiet project Packing list opens a new chat.">
</picture>

The animation shows the optional [T3 Code sidebar](#t3-code-sidebar-experimental) for macOS in a drawn window with invented chats. Klingel also runs in any browser.

## Requirements

- macOS or Linux
- Node.js 22 or newer
- [T3 Code](https://github.com/pingdotgg/t3code) 0.1.18. Local folders and SSH need the `t3` command on the computer with the projects.
- `init --linked` and `init --t3` need a running T3 Code server on your laptop. Install the local `t3` command to find it or pass `--t3-port <port>` with its local HTTP port.

## Install

If all your projects are on one remote computer, run **one** command on your laptop. Use SSH if you already have it set up. Replace `winter-box` with your alias and keep the quotes around the remote folder.

```sh
npx klingel init --ssh winter-box '~/code' --start
```

Already linked in T3 Code? You can use that connection without SSH.

```sh
npx klingel init --linked --start
```

Both commands preview the names, ask before saving and print the address to open.

For projects on this computer, run `npx klingel init --start`. Open `http://127.0.0.1:43110`. Next time, run `npx klingel`. To get the shorter command, install with `npm install -g klingel`.

Try `npx klingel --demo` for an invented example. Click **Online shop** to see its question. The demo reads no configuration, runs no T3 commands and forgets edits when it stops.

Groups and projects keep the order from your configuration. Activity never moves them. Groups start folded and your browser remembers the ones you open. The number shows how many projects a group has.

**Input** means that a chat waits for your answer. **Failed** means that a chat stopped with an error. **Done** means that a chat finished and you have not looked at it yet. This state needs the [`t3Projects`](#new-t3-code-projects) option. A quiet project shows the time of its last activity instead.

Use **↑** and **↓** to move through visible rows. Press **Enter** to open a project or chat, or to expand a group. Press **1** to **9** to jump to a group in display order. Press **/** to search.

### Folders and disks

With no folder, `klingel init` offers the projects T3 Code knows here, even on different disks. Choose **Read only** at the [T3 sign-in](https://github.com/pingdotgg/t3code/blob/9384ab0a2108875db4043c17c9e9ed849fda1535/docs/user/outside-agents.md). Klingel revokes access after import. You can also enter folders one per line.

```sh
klingel init --t3 ~/code "/Volumes/Blue Disk/art"
```

Omit `--t3` to search just the folders you give. Missing folders and unsupported T3 paths are reported and skipped. A root can be a symlink. Scanning the same folder again keeps your names and hidden projects.

A scan goes four levels deep by default. Try `--depth 8` for more. For a long list, choose groups or type `recent 30` for projects active in the last month. Scripts can use `--recent 30 --yes`.

If a drive or computer drops out, the page says **Not connected**. The last chats stay visible in memory. Opening is disabled until it returns. If the mount point changed, correct all its paths with `klingel relocate --disk /Volumes/Disk "/Volumes/Disk 1"`. Names and groups stay. No files move.

| Command | What it does |
| --- | --- |
| `klingel` | start the page (`--port` to change the port) |
| `klingel --demo` | start with invented projects |
| `klingel init [folder...]` | preview projects and add them (`--yes` skips selection and confirmation) |
| `klingel relocate <name> <folder>` | correct a single project path |
| `klingel list [query]` | projects, state and open chats (`--json` for scripts) |
| `klingel path <name>` | print the folder of a project |
| `klingel open <name>` | open it in T3 Code |
| `klingel service install` | start at login, macOS only, needs the global install |

## Several machines

Start with one computer. Add another at any time with `klingel init`. The same folder on two machines counts twice. Find a machine by name in search or use `--machine` with `list`, `path`, `open`, `rename`, `move`, `hide` and `show`. Use `--machine local` for this computer.

**SSH.** Check the host key first. Try `ssh winter-box t3 --version`. If the command is missing, install `t3` there or add it to the SSH session’s `PATH`. Keep keys and ports in SSH settings. You need no remote Klingel installation or new listening port. With no folder, the scan starts in the remote home folder.

```sh
klingel init --ssh winter-box --machine Workshop '~/code'
klingel init --machine Workshop '/work/design'
klingel list --machine Workshop
klingel open --machine Workshop "Online shop"
```

The first command saves the alias as **Workshop**. Without `--machine` the suggested name is **Remote**. One SSH connection reads all visible projects on each computer.

**Linked in T3 Code.** On the laptop, open **Settings → Environments → Linked environments** and [link the other computer](https://github.com/pingdotgg/t3code/blob/9384ab0a2108875db4043c17c9e9ed849fda1535/docs/user/remote-access.md#link-another-environment). Pairing an app alone does not create this link. Run `klingel init --linked --start`. Open the sign-in link on the laptop and choose **Read only**. If several computers are linked, pick one. No SSH setup is needed.

Klingel keeps the grant in memory and revokes it on normal exit. It renews a lost session after a T3 restart. If T3 reports a public Connect URL, pass `--t3-port <port>` with its local HTTP port. [T3’s documentation](https://github.com/pingdotgg/t3code/blob/9384ab0a2108875db4043c17c9e9ed849fda1535/docs/user/remote-access.md#more-machines-with-t3-chat) lists three host machines per free T3 Connect account.

**Starting at login.** Use SSH with the macOS service. Linked computers need approval in a terminal each time Klingel starts. To use them alongside the service, run `klingel --port 0`, approve access and open the address it prints. Keep that terminal open. Interactive `list` and `open` can ask for their own approval.

To open a chat, add its machine in **T3 Code → Settings → Environments** on the device you use. For an empty project, a draft needs its T3 project and environment IDs. Linked imports supply both. For SSH, set `t3` on the project and `environment` on the machine if Klingel cannot learn them from chats.

### Linux without a desktop

Klingel can live on a VPS. Run `klingel --port 45480` there. On your laptop, keep this tunnel open, replacing `winter-box` with your SSH alias.

```sh
ssh -N -L 127.0.0.1:45480:127.0.0.1:45480 winter-box
```

Open `http://127.0.0.1:45480` on the laptop. Use the same free port at both ends for the Host and Origin checks. The tunnel gives you local access, including the name editor. Chat links open on the laptop. Without a display, `klingel open` prints the link.

## Where the names come from

Folder names are a starting point. `init` suggests the folder name for a project and the parent folder name for its group. It shows both before it writes.

Rename any project or group on the local page under **Settings**, or use `klingel rename`. Select **Edit** next to a name, or focus it in the main list and press **F2**. Clear the name and save to restore the folder name. Folders, T3 projects and chats stay unchanged.

Pick a group to move a project. **Hide** removes a project or group from the list. It then appears under **Hidden**, and **Show** brings it back. If everything is hidden, the page links straight to it.

Only Klingel’s configuration changes. Your folders and T3 projects keep their names. Chats keep their titles from T3 Code. A later `init` keeps your choices.

| Command | What it does |
| --- | --- |
| `klingel rename <name> <new name>` | rename a project |
| `klingel rename --group <old> <new>` | rename a group |
| `klingel move <project> <group>` | move a project into a group, creating it if needed |
| `klingel hide <name>` | hide a project or group |
| `klingel show <name>` | show it again |
| `klingel edit` | print the configuration path and open it with `$VISUAL` or `$EDITOR` if set |

Quote names with spaces, as in `klingel rename shop "Online shop"`. If several names match, Klingel lists them. Use `group/project` to pick one, or `--group` to hide or show a group.

## Languages and themes

The page follows your browser language and system theme. Open **Settings** with the gear to choose a language, a mode (System, Light or Dark) and colors (Original, Berlin door, Plum, Sand or Forest). Each browser remembers its choices. The sidebar inside T3 Code follows the T3 Code theme instead, including your own themes.

The page supports English, German, Spanish, French, Italian, Brazilian Portuguese, Dutch, Polish, Turkish, Ukrainian, Arabic (right to left), Japanese, Korean and Simplified Chinese. Other languages fall back to English. The command line stays in English.

## New T3 Code projects

Set `"t3Projects": true` in `config.json` to add new local T3 Code projects while the page is in use. Klingel looks every 30 seconds. A title such as **Shop · Website** goes into your **Shop** group. Other projects join the group for their parent folder. To keep a project off the page, hide it. If you delete its entry, it comes back.

The option also turns on **Done** for chats on this computer. Klingel compares the end of the last run with your last visit to the chat.

This option reads T3 Code’s local database, without writing to it. The format is private, so a T3 Code update can break it. Your existing list then stays as it is, and finished chats count as quiet. It needs Node.js 22.13 or later.

## T3 Code sidebar (experimental)

On macOS, `klingel t3-frontend [folder]` copies the built frontend from T3 Code (Beta) in Applications. It leaves the app alone. The default folder is `~/.local/share/klingel/t3-frontend`. Keep it private. A custom frontend runs with T3 Code’s desktop permissions.

1. Set `"t3Frontend": true` in `config.json` and run Klingel on its configured port. Only `t3code://app` can embed the local sidebar. Embedding is off by default.
2. Run `klingel t3-frontend`. Save unsent work. In T3 Code choose **View → Use Custom Frontend…**, paste the printed path and choose **Trust and Use**.
3. Click a chat to open it. The top button or **⌥⌘K** hides the sidebar completely. The bell beside the window controls brings it back. Its red number counts the projects with **Input** or **Failed**. The project of the open chat is highlighted. Click a project without chats to open it in T3 Code. For projects on other computers, start new chats in T3 Code.

After a T3 Code update or port change, repeat the command. It replaces the entire marked folder. To switch back, choose **View → Restore Bundled Frontend** and remove the setting.

## Phone access (optional)

The server only listens on `127.0.0.1`. To reach it from your phone, use [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve). It stays inside your tailnet. Never use Funnel, which publishes to the whole internet.

1. Add your machine's tailnet name and your Tailscale login to the configuration.

```json
{
  "hosts": ["my-machine.my-tailnet.ts.net:8453"],
  "allowedLogins": ["you@example.com"],
  "groups": []
}
```

Keep your existing `groups`. The empty list only makes the example complete.

2. Run `tailscale serve --bg --https=8453 http://127.0.0.1:43110`.
3. Open `https://my-machine.my-tailnet.ts.net:8453` on the phone. You can add it to the home screen.

An allowed Tailscale login can read the visible list and follow links into the T3 Code app. The name editor, hidden entries and window controls are available only on the local computer. See [Security](SECURITY.md).

## Configuration

Klingel reloads `~/.config/klingel/config.json` when you edit it. Restart after changing `port` or `t3Port`. When you add the first linked computer to a running page, start Klingel in a terminal to approve access.

```json
{
  "port": 43110,
  "groups": [
    { "name": "Business", "order": 1, "projects": [
      { "name": "Online shop", "path": "~/code/business/shop" },
      { "name": "Old catalog", "path": "~/code/business/archive", "hidden": true }
    ] }
  ]
}
```

- A project needs `name` and an absolute `path` (`~/` works for local and SSH folders). Leave out `machine` for local projects.
- `init` adds a `machines` list when needed. SSH entries have `name` and `host`. Linked entries have `name`, `"via": "t3"` and `environment`. A project's `machine` refers to its display name.
- `order` sorts groups and projects. `hidden` removes a group or project, including other entries for the same folder on that machine.
- Set `t3` to the T3 project ID to open a draft by link.
- When you rename a group, `initName` remembers its suggested name for future scans. If a group has no single parent folder, clearing its name restores the original group name.

## Privacy

- No telemetry. The page loads everything locally. Only the computers you select receive SSH requests. Linked reads go through your local T3 server.
- Chat titles are read from T3 Code, held in memory and shown to you. No chat content is stored or logged. The log holds fixed messages only.
- Your browser remembers the names of open groups, language, mode and colors.
- The server checks `Host` and `Origin` and sends a strict content security policy. It limits command time and output. Only SSH uses a shell on the other computer.
- Anyone who can run programs on your computer can read and edit the list. It is meant for a single-user machine.

## Limits

- A failed chat keeps its state until you continue or settle it.
- Without `t3Projects`, and for projects on other computers, finished chats count as quiet.
- If a local subagent has a question, its main chat shows **Input** after about 30 seconds. Klingel checks up to four subagents per project. If a check fails or there are more, the state is unknown. Subagents on SSH and linked computers, and subagents of subagents, still look like running work.
- A question at the end of a normal message is not a request in T3 Code, so Klingel cannot see it.
- Folder scans find Git repositories. They skip linked worktrees, submodules, hidden folders, system folders and backups. You can import projects outside Git from T3 Code.
- If a folder check times out during `init`, Klingel compares that path as written. Check the preview for duplicates if you use symlinks.
- Klingel checks one folder at a time per drive under `/Volumes`, `/mnt`, `/net`, `/media/<user>` and `/run/media/<user>`. Elsewhere, it allows two checks per parent folder. If both get stuck, siblings can look disconnected until one check exits. The overall limit is 16 checks.
- Recent activity uses Git file dates or the folder date, and T3’s project update time for imported entries.
- Linked reads need a foreground sign-in. T3 reports whether the computer answers, but cannot tell Klingel if an individual drive on that linked computer is mounted. SSH can check those folders directly.
- Opening a local folder with `t3 app` needs the T3 Code desktop app and can add the folder to it. Remote folders never go to `t3 app`.
- The links that open a new draft are not documented by T3 Code and may change.
- Local reads run three at a time. Up to four remote computers get 12 seconds per batch. Interrupted reads keep their last result. A project that takes the whole batch gets another turn after its neighbors.
- `list` shows local results as soon as they are ready. It waits for remote results when you select only remote projects. It asks for T3 sign-in only when every selected project is linked. Use `list --machine <name>` to select one computer. Scripts and `--json` need an approved page for linked data.
- Windows is not supported.

## Uninstall

```sh
klingel service uninstall                 # if you installed the service
tailscale serve --bg --https=8453 off    # if you set up phone access
npm uninstall -g klingel
rm -r ~/.config/klingel
```

## Issues

[Open an issue on GitHub](https://github.com/pmochine/klingel/issues) or contact [@philippmochine on X](https://x.com/philippmochine). For security problems, follow the [security policy](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE).
