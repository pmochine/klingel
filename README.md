<p align="center">
  <img src="docs/images/banner.webp" width="100%" alt="A brass doorbell panel at a Berlin apartment door. Two bells glow red, and a white glove points at one of them.">
</p>

<h1 align="center">Klingel</h1>

<p align="center">
  <em>(KLING-el), German for doorbell.</em>
</p>

<p align="center">
  <strong>Every project has a name on the door.</strong><br>
  Klingel shows you who's ringing.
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

Klingel brings projects from one computer or many to a single page. See what needs you, what’s running and what’s ready to review. Tap a waiting project to open its chat in T3 Code.

Other computers use SSH. Tailscale is optional and only needed for the phone setup below.

Unofficial. Not affiliated with or endorsed by T3 Tools, Inc.

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/images/klingel-dark.png">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/klingel-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/klingel-dark.gif">
  <img src="docs/images/klingel-light.gif" width="100%" alt="One of 13 projects needs an answer. Tapping Online shop opens its Weekend discount chat about sale items. In real use it opens in T3 Code. The demo returns to all 13 projects.">
</picture>

## Requirements

- macOS or Linux
- Node.js 22 or newer
- [T3 Code](https://github.com/pingdotgg/t3code) with `t3` on the `PATH` of each computer that holds projects. Developed against `t3` 0.1.18.

[herdr](https://herdr.dev) and cmux are optional and stay off unless you turn them on.

## Install

Try the demo with invented projects. It reads no configuration and runs no T3 commands. Demo edits stay in memory until the server stops.

```sh
npx klingel --demo
```

On a phone, tap **Business** first. Tap **Online shop** to see the question about a discount. Choose **All** for the full list.

Then add your own projects and start the page.

```sh
npx klingel init ~/code
npx klingel
```

Open `http://127.0.0.1:43110`. The `init` command looks for Git repositories up to four folders deep. It shows a preview and asks before writing.

To get the command `klingel`, install globally with `npm install -g klingel`.

| Command | What it does |
| --- | --- |
| `klingel` | start the page (`--port` to change the port) |
| `klingel --demo` | start with invented projects |
| `klingel init [folder...]` | find repositories and add them (`--yes` skips the question) |
| `klingel list [query]` | projects, state and open chats (`--json` for scripts) |
| `klingel path <name>` | print the folder of a project |
| `klingel open <name>` | open it in T3 Code (`--herdr` for herdr) |
| `klingel service install` | start at login, macOS only, needs the global install |

## Several machines

Run Klingel on one computer. It reads the others over SSH using your usual keys and aliases. The other machines need no Klingel installation or new listening port. Make sure you already trust each host key and can run `t3` over SSH without a prompt.

Run `klingel edit`. Add a `machines` list alongside your existing `groups`. Each `host` is an SSH host or alias. Keep ports and keys in your SSH configuration.

```json
{
  "machines": [{ "name": "Workshop", "host": "winter-box" }],
  "groups": [{
    "name": "Business",
    "projects": [
      { "name": "Online shop", "path": "~/code/shop" },
      { "name": "Online shop", "path": "~/code/shop", "machine": "Workshop" }
    ]
  }]
}
```

Leave out `machine` for local projects. Matching folder trees can share a group. The same path on another computer is a separate project. Search the page by machine name, or use `--machine` with `list`, `path`, `open`, `rename`, `move`, `hide` and `show`. Use `--machine local` for this computer.

```sh
klingel init --machine Workshop '~/code'
klingel list --machine Workshop
klingel open --machine Workshop "Online shop"
klingel rename --machine Workshop "Online shop" "Outlet"
```

Quote `'~/code'` so the remote computer expands it. With no folder, the scan starts in the remote home folder. Check the preview before saving. One SSH session reads all visible projects on each machine. If a machine goes offline, its last results stay marked as old until it answers again.

To open a remote chat, add the machine in **T3 Code → Settings → Environments** on the device you use. Klingel follows the chat link. For a project without a chat, a draft needs a T3 project ID (`t3` on the project) and an environment ID. Klingel learns the latter from other chats on the same machine, or you can set `environment` on the machine.

SSH reads work without T3 Connect. If you use it, [T3 Code’s documentation](https://github.com/pingdotgg/t3code/blob/9384ab0a2108875db4043c17c9e9ed849fda1535/docs/user/remote-access.md#more-machines-with-t3-chat) lists three host machines per free T3 Connect account.

### Linux without a desktop

Klingel can live on a VPS. Run `klingel --port 45480` there. On your laptop, keep this tunnel open, replacing `winter-box` with your SSH alias.

```sh
ssh -N -L 127.0.0.1:45480:127.0.0.1:45480 winter-box
```

Open `http://127.0.0.1:45480` on the laptop. Use the same free port at both ends for the Host and Origin checks. The tunnel gives you local access, including the name editor. Chat links open on the laptop. Without a display, `klingel open` prints the link.

## Where the names come from

Folder names are a starting point. `init` suggests the folder name for a project and the parent folder name for its group. It shows both before it writes.

Rename any project or group on the local page under **Settings → Projects and groups**, or use `klingel rename`. Select a name to edit it, or focus it in the main list and press **F2**. Clear the name and save to restore the folder name.

Pick a group to move a project. Use **Show in list** to hide or restore a project or group. Hidden entries stay in the editor. If everything is hidden, the page links straight to it.

Only Klingel’s configuration changes. Your folders and T3 projects keep their names. Chats keep their titles from T3 Code. A later `init` only adds new repositories.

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

The page follows your browser language and system theme. Open **Settings** beside the name to choose a language, a mode (System, Light or Dark) and colors (Original, Berlin door, Plum, Sand or Forest). Each browser remembers its choices.

The page supports English, German, Spanish, French, Italian, Brazilian Portuguese, Dutch, Polish, Turkish, Ukrainian, Arabic (right to left), Japanese, Korean and Simplified Chinese. Other languages fall back to English. The command line stays in English.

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

`~/.config/klingel/config.json`. The page picks up changes without a restart, except for `port`.

```json
{
  "port": 43110,
  "herdr": false,
  "cmux": false,
  "groups": [
    { "name": "Business", "order": 1, "projects": [
      { "name": "Online shop", "path": "~/code/business/shop" },
      { "name": "Old catalog", "path": "~/code/business/archive", "hidden": true }
    ] }
  ]
}
```

- A project needs `name` and an absolute `path` (`~/` works).
- `order` sorts groups and projects. `hidden` removes a group or project, including other entries for the same folder on that machine.
- Set `t3` to the T3 project ID to open a draft by link.
- When you rename a group, `initName` remembers its suggested name for future scans. If a group has no single parent folder, clearing its name restores the original group name.
- With `"herdr": true`, a group or local project can set `session`. A project can also set `workspace` by ID or label.
- Set `"open": "herdr"` to open herdr on click. Set `"cmux": true` to bring the cmux window with that session to the front.

## Privacy

- No telemetry. The page loads everything locally. Only configured machines receive SSH requests.
- Chat titles are read from `t3`, held in memory and shown to you. No chat content is stored or logged. The log holds fixed messages only.
- Your browser remembers the view, folded group names, language, mode and colors.
- The server checks `Host` and `Origin` and sends a strict content security policy. It limits command time and output. Only SSH uses a shell on the other computer.
- Anyone who can run programs on your computer can read and edit the list. It is meant for a single-user machine.

## Limits

- "To review" needs herdr. T3 Code does not report whether you have seen a finished chat, so without herdr finished chats count as quiet.
- `init` finds Git repositories only. You can add other folders with `klingel edit`.
- Linked worktrees and submodules are skipped by `init`.
- Opening a local folder with `t3 app` needs the T3 Code desktop app and can add the folder to it. Remote folders never go to `t3 app`.
- The links that open a new draft are not documented by T3 Code and may change.
- Local reads run three at a time. SSH reads run on up to four machines at once, with a 12-second limit per batch. A long first read can leave some projects marked as checking.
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
