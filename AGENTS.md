# Notes for agents and contributors

- English everywhere. Short, plain sentences. No em dashes in the documentation.
- No real project, client, host or login names and no home paths, also not in tests. Use invented data.
- No runtime dependencies. The published package is plain JavaScript in `dist` and `public`.
- Security properties that must stay: listen on 127.0.0.1 only, Host and Origin checks, strict CSP, no shell, limits and timeouts for subprocesses, open windows only from the local machine, no telemetry, never store or log chat content.
- The page only reads T3 Code and opens a project on click. It sends nothing and starts no agent.
- One list: every project in its group, in the configured order. Activity never sorts it. A question only adds red. If nobody waits, show nothing and never claim it, because a state can be unknown.
- Keep the look as it is: a calm list with state dots that follows the system theme. No T3 Code logo or wordmark.
- Product name, package name, command name, config folder and LaunchAgent label come from `package.json` (`productName`, `name`, key of `bin`) through `src/meta.ts` and the `{{product}}` placeholder. To rename, change them there, then update the documentation and `package-lock.json`.

## Check

```sh
npm ci
npm run check && npm run build && npm test
npx playwright install chromium webkit
npm run browser && npm run browser -- --webkit
```

Run these checks locally before each push to `main`. GitHub Actions runs only for pull requests or when someone starts it by hand. Do not start it by default.
