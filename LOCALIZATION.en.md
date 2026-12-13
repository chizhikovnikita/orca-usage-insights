[Русский](LOCALIZATION.md) · **English**

# Usage Insights localization

The panel supports Russian (`ru`, the default) and English (`en`). The language selector beside Filters updates the open panel immediately. The plugin saves the choice in its own settings (`settings:own`, key `interfaceLanguage`) and restores it when the panel reopens. Russian is used whenever the saved setting has no supported value.

## Updating translations

1. Add or update the same key in both dictionaries in [src/core/i18n.mjs](src/core/i18n.mjs). Use named placeholders such as `{{name}}` for dynamic text and keep their names consistent across languages.
2. Pass message keys to the translation helpers from the localization module. Format numbers, dates and amounts using the selected language. Costs are calculated and displayed in US dollars (USD). Preserve provider and model names, user paths, commands and identifiers as supplied.
3. Check related labels, tooltips, status and error messages, including accessible control names and chart labels.
4. Update the Russian and English documentation when the behavior it describes changes.

## Build and verification

Run these commands from the repository root.

```sh
node scripts/build.mjs
node --test tests/*.test.mjs
```

The build embeds the localization module in [panel/index.html](panel/index.html). When the generated file changes, include it in the same commit.

For a manual check, run `orca plugin dev load .` to load the plugin in Orca. Check the first open with clean settings, switch both ways using the selector beside Filters and reopen the panel to verify the choice persists. Check that the open views update and the active filters stay selected. Review labels and formats in Usage, Breakdown, charts and the status bar. Testing in Orca inside a virtual machine requires an available VM.
