# Android APK — Хронометр Адена

Нативная Android-оболочка на базе **Capacitor** собирает мобильную версию «Хронометра Адена» в полноценный установочный файл **`.apk`** с:
- облегчённым мобильным интерфейсом (Ближайшие события, Таймеры, Персонажи, Облачный мониторинг с ПК);
- нативными системными уведомлениями Android (`@capacitor/local-notifications`), включая фоновые уведомления по расписанию таймеров и событиям;
- подключением к облачному мониторингу (`chrono-aden`) по Email и паролю.

## Автоматическая сборка через GitHub Actions
При каждом релизе (обновление версии в `desktop/package.json` или запуск workflow **Build Desktop App** вручную) GitHub Actions автоматически собирает файл:
`Aden-Chronometer-<версия>-android.apk`
и прикрепляет его к релизу в **GitHub Releases** (и в Artifacts) рядом с Windows `.exe`.

## Локальная сборка APK (нужны Node.js 24+, Java 21 и Android SDK)
```bash
npm install
npm run build
npx cap add android
node mobile/setup-android.cjs
npx cap sync android
cd android && ./gradlew assembleDebug
```
Готовый файл появится в `android/app/build/outputs/apk/debug/app-debug.apk`.
