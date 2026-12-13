# Usage Insights repository instructions

- Keep Russian and English messages in sync in [src/core/i18n.mjs](src/core/i18n.mjs). Use named placeholders consistently and preserve source identifiers and USD costs.
- The panel defaults to Russian. Persist the language in the plugin's own `interfaceLanguage` setting and apply changes to the open panel.
- Commit a refreshed `panel/index.html` when panel source or translations change. Build with `node scripts/build.mjs` and verify with `node --test tests/*.test.mjs`.
- Update both [README.md](README.md) and [README.en.md](README.en.md) when user-facing behavior changes. Follow the [localization guide in Russian](LOCALIZATION.md) or [English](LOCALIZATION.en.md).
