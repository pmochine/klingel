# Klingel

*Every project has a name on the door. Klingel shows you who's ringing.*

Klingel (KLING-el) is German for doorbell. Picture the panel at a Berlin front door with every name on it, also the quiet neighbors.

A small local web page and command line tool that lists all your coding projects, grouped, including the quiet ones, sorted by who is waiting: needs you, working, to review, quiet. One click or tap opens the right chat in T3 Code.

Unofficial. Not affiliated with or endorsed by T3 Tools, Inc.

![The demo page with invented projects](docs/screenshot.png)

## Requirements

- macOS or Linux
- Node.js 22 or newer
- [T3 Code](https://github.com/pingdotgg/t3code) with the `t3` command on your `PATH`. Developed against `t3` 0.1.18.

[herdr](https://herdr.dev) and cmux are optional and stay off unless you turn them on.

## Install

Try it with invented projects first. This touches neither T3 Code nor your files.

```sh
npx klingel --demo
```

Then add your own projects and start the page.

```sh
npx klingel init ~/code
npx klingel
```

The page is at `http://127.0.0.1:43110`. `init` looks for git repositories up to four folders deep, groups them by parent folder, shows a preview and asks before it writes. Run it again any time: it only adds.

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

Requests that come through Tailscale can read the list. They cannot open windows on your computer. On the phone, tapping a project follows a link into the T3 Code app.

## Configuration

`~/.config/klingel/config.json`. The page picks up changes without a restart, except for `port`.

```json
{
  "port": 43110,
  "herdr": false,
  "cmux": false,
  "groups": [
    { "name": "Studio", "order": 1, "projects": [
      { "name": "paper-kite", "path": "~/code/studio/paper-kite" },
      { "name": "old-site", "path": "~/code/studio/old-site", "hidden": true }
    ] }
  ]
}
```

- A project needs `name` and an absolute `path` (`~/` works).
- `order` sorts groups and projects. `hidden` removes a group or project, including other entries for the same folder.
- `t3`: the T3 project id, only needed to open a project without any chat straight from the phone.
- With `"herdr": true`, a group or project can set `session`, a project can set `workspace` (id or label), and `"open": "herdr"` makes the main click open herdr instead of T3 Code. `"cmux": true` also brings the cmux window with that session to the front.

## Privacy

- No telemetry and no requests to outside services.
- Chat titles are read from `t3`, held in memory and shown to you. No chat content is stored or logged. The log holds fixed messages only.
- Your browser stores two view choices, one of them with the names of folded groups.
- The server checks the `Host` and `Origin` headers, sends a strict content security policy and starts programs without a shell, with time and output limits.
- Anyone who can run programs on your computer can read the list. It is meant for a single-user machine.

## Limits

- "To review" needs herdr. T3 Code does not report whether you have seen a finished chat, so without herdr finished chats count as quiet.
- `t3` has no command that lists projects, so `init` finds git repositories only. Folders without git can be added by hand.
- Linked worktrees and submodules are skipped by `init`.
- Opening a project that has no chat uses `t3 app`, which needs the T3 Code desktop app. If T3 Code does not know the project, this command adds it.
- The links that open a new draft on a phone are not documented by T3 Code and may change.
- Each refresh runs `t3` once per project, three at a time. With very many projects the first load takes a while.
- Windows is not supported.

## Uninstall

```sh
klingel service uninstall                 # if you installed the service
tailscale serve --bg --https=8453 off    # if you set up phone access
npm uninstall -g klingel
rm -r ~/.config/klingel
```

## License

MIT, see [LICENSE](LICENSE).
