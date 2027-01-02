# Contributing to Klingel

Use invented projects and chats in examples, screenshots and tests. Keep the command line and documentation in English. The page uses local translations.

## Fix or add a language

The first translations were made with AI. They need a review by native speakers. A fix to a single phrase is welcome.

1. Find your file in [public/locales](public/locales). For a new language, copy [en.json](public/locales/en.json) and name the copy with its language tag, such as `de.json`.
2. Translate the values. Keep the keys and every placeholder, such as `{count}` and `{project}`. You can move placeholders to fit the sentence. Use short, natural text and plain strings without markup.
3. For a new language, add its tag and its name in that language to [public/languages.js](public/languages.js). This also lets the local server serve the file. For a right-to-left language, update the direction in [public/i18n.js](public/i18n.js) and its browser test.
4. Start `npm run demo -- --port 0`. Open the printed address. Choose the language in Settings and try both views, search and a demo chat at 390 px.

The page uses `Intl` for times, dates and counts. Use the `One` and `Few` forms where your language needs them. Use `Other` for the remaining counts. Repeat the same wording when the form does not change. Leave names, paths and chat titles alone.

## Check your change

```sh
npm ci
npm run check && npm run build && npm test
npx playwright install chromium webkit
npm run browser && npm run browser -- --webkit
```

The tests compare each language with English. Missing or extra keys and changed placeholders fail the check. Browser tests use invented data and free local ports.

## README pictures

After replacing [public/icon.svg](public/icon.svg), run `npm run icons` with Chromium installed. The PNGs leave a small margin for circular masks. The browser tests check the safe area.

With Chromium and FFmpeg installed, run `npm run pictures`. The [script](scripts/pictures.ts) starts its own server on a free port and puts the real sidebar into a [drawn window](scripts/workspace.ts) with invented chats. It writes the two stills and two animations to [docs/images](docs/images).
