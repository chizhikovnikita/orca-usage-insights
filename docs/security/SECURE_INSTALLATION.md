# Usage Insights — установка проверенной копии

Для проверки в изолированной среде используйте [коммит с исправлениями](https://github.com/chizhikovnikita/orca-usage-insights/commit/d6ced196c463240257abcf6c0d066b4127548679) `d6ced196c463240257abcf6c0d066b4127548679`. Исходный SHA из отчёта относится к коду **до исправлений**. Сверьте нужную ревизию с независимо сохранёнными данными. См. [результаты по всем шести форкам](ORCA_PLUGINS_SECURITY_AUDIT.md).

После получения независимого одобрения конкретного SHA откройте чистую копию в одноразовой ВМ. Без действующих учётных данных, общих папок, буфера обмена, настоящих проектов и SSH-агента. Отключите исходящую сеть по умолчанию. Получение доверенных пакетов и доступ к публичному Git отделите от запуска тестов.

1. Загрузите ветку форка командой `git clone --branch audit/hardening --single-branch -c core.autocrlf=false https://github.com/chizhikovnikita/orca-usage-insights.git reviewed-copy`. Для автономной установки можно указать путь к проверенному Git-bundle. Не инициализируйте подмодули.
2. Перейдите в reviewed-copy и выполните `git switch --detach d6ced196c463240257abcf6c0d066b4127548679`. Сравните все 40 символов `git rev-parse HEAD` с независимо сохранённым значением. Убедитесь в чистоте `git status --porcelain`. Проверьте происхождение и подпись, когда она есть. Номер версии в манифесте у форка и оригинала может совпадать.
3. Проверьте код `.github/security/check.py` до запуска. На чистом дереве выполните `python -I -S .github/security/check.py` с Python 3.11+. В Linux можно дополнительно выполнить `sha256sum -c docs/security/SHA256SUMS` из корня. При расхождении остановитесь. Не создавайте новые суммы для обхода ошибки.

## Сборка и тестирование в ВМ

`node scripts/build.mjs`, `git diff --exit-code -- panel/index.html` и `node --test tests/*.test.mjs` на Windows, Linux и macOS, с Node 22 с поддержкой node:sqlite. Использовать только временные каталоги и тестовую базу.

## Подключение к Orca 1.4.308

- В отдельной тестовой Orca используйте `orca plugin install .` в проверенной чистой копии. Для нового локального источника ожидается `local.usage-insights`. Не нажимайте Update из изменяющейся папки.
- Для установки по Git выберите **Settings → Plugins → Add plugin → From a Git URL**. Введите `https://github.com/chizhikovnikita/orca-usage-insights.git#d6ced196c463240257abcf6c0d066b4127548679`. Проверьте владельца `chizhikovnikita` и ключ `chizhikovnikita.usage-insights`. Не одобряйте другую ревизию или запрос новых прав.
- В **Settings → Plugins** отключите **Update plugins automatically**. Для проверки происхождения локально сверьте только соответствующую запись `plugins.lock.json` профиля — `source.kind` равен `git`, `source.url` указывает на форк, `source.ref` и `resolvedCommit` совпадают с SHA. Для папки источником будет `local-path`. Не копируйте весь профиль в отчёты.
- Убедитесь, что исходная версия, разработческая копия и сторонний каталог не активированы параллельно. Поле repository само не закрепляет источник. URL без SHA может выбрать старый тег даже после обновления main. Полный SHA обрабатывается как pinned. [Код разрешения Git](https://github.com/stablyai/orca/blob/793dd75aa78902f328be633ec0dff17550b74cb3/src/main/plugins/installation/plugin-git-ref-resolution.ts#L162-L195) и [код обновления](https://github.com/stablyai/orca/blob/793dd75aa78902f328be633ec0dff17550b74cb3/src/main/plugins/cli/plugin-cli-update.ts#L49-L76).

## Условие допуска

При старте, Refresh и Breakdown не должно быть SSH и внешнего HTTP. Проверить один выбранный хост, отсутствие Python, отказ при неизвестном ключе, обновление цен только по клику, отсутствие маркеров тестовых сообщений в Explain и постоянных деталях.

Записать обращения к сети, файловой системе и процессам без содержимого команд, сессий и секретов. Сопоставить результат с [границами доступа](PERMISSIONS.md). Если исходные хеши изменились или остаются неразрешённые существенные риски, отложить допуск.
