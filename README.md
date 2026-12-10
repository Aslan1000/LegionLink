# LegionLink — Телеметрия и пульт управления Lenovo Legion для iPhone

**LegionLink** — кроссплатформенная система «ПК-сервер + iOS-приложение», созданная для мониторинга и удалённого управления ноутбуком **Lenovo Legion Pro 5** (Intel Core Ultra 9 275HX, NVIDIA RTX 5070 и др.) с iPhone по локальной Wi-Fi сети, с автоматической облачной сборкой неподписанного `.ipa` через GitHub Actions без Mac.

---

## Возможности

### 1. ПК-агент для Windows (`pc-agent/`)
- **Фоновый сервис в системном трее** (`FastAPI` + `WebSockets` + `pystray`):
  - Меню в трее: **«Показать QR-код подключения»**, **«Открыть macros.json»**, **«Автозапуск»** (через реестр Windows `HKCU\...\Run`), **«Выход»**.
- **Телеметрия в реальном времени** (обновление каждые **1.5 секунды** по WebSocket):
  - **CPU**: загрузка (%), частота (ГГц), модель и температура (многоуровневый сбор: *LibreHardwareMonitor HTTP/WMI → OpenHardwareMonitor WMI → Windows ThermalZone*).
  - **GPU**: загрузка (%), температура (°C), видеопамять VRAM (ГБ и %), энергопотребление (Вт) через `pynvml` с автоматическим фолбэком на `nvidia-smi`.
  - **ОЗУ**: занято / всего / свободно (ГБ и %).
  - **Батарея и питание**: процент заряда, статус питания (*От сети 300W AC / Type-C PD / От батареи*), оставшееся время и активный план электропитания Windows.
  - **Дисплей**: текущая частота обновления экрана (Гц) и разрешение через Win32 API (`EnumDisplaySettingsW`).
- **Управление ноутбуком** (с проверкой 6-значного PIN-токена на каждом подключении и команде):
  - **Режимы производительности**: *Quiet / Balanced / Performance* через **Lenovo Legion Toolkit CLI (`llt.exe`)** с автоматическим фолбэком на планы электропитания Windows (`powercfg` + Modern Standby Power Overlay).
  - **Conservation Mode (80%)**: включение/выключение ограничения заряда батареи через `llt.exe`.
  - **Аудио и медиа**: точная громкость (слайдер 0–100%, ±5%, Мут через Windows Core Audio `pycaw`) и управление плеером (*Play/Pause, Next, Prev*).
  - **Питание ПК**: блокировка экрана, переход в сон (`SetSuspendState`), выключение по таймеру (15 / 30 / 60 / 120 мин) с возможностью отмены.
- **Пользовательский макро-пульт (`macros.json`)**:
  - Запуск приложений (автопоиск **Roblox Studio**, **Blender**, **Discord** и любых программ), отправка горячих клавиш (`pyautogui` / `keyboard`), сохранение скриншотов в `Изображения\LegionLink`.
- **Быстрое и безопасное подключение**:
  - Автогенерация случайного 6-значного PIN-токена при первом запуске, защита от подбора (rate-limiting), вывод QR-кода в тёмном окне Windows и в консоли.

### 2. Мобильный клиент для iPhone (`ios-app/`)
- Фирменный тёмный интерфейс в стиле **Lenovo Legion** (`#0B0D12`, неоново-голубой Quiet, синий Balanced, алый Performance).
- **5 экранов**:
  1. **Дашборд**: крупные круговые SVG-датчики температуры и загрузки CPU/GPU, прогресс-бар ОЗУ, статус батареи, питания 300W/Type-C, плана Windows и частоты экрана (Гц).
  2. **Управление Legion**: переключение режимов *Quiet / Balanced / Performance*, тумблер *Conservation Mode (80%)*, слайдер громкости, медиаплеер, блокировка / сон / таймер выключения.
  3. **Удалённый экран (AnyDesk-режим)**: живая трансляция экрана ноутбука по выделенному WebSocket `/ws/screen` с контролем задержки (3 пресета качества *Быстро / Баланс / HD*, выбор монитора, зум 1×/1.8×/2.5×), два режима управления (**Touch-экран** с тапом/двойным тапом/удержанием ПКМ/Drag и **Тачпад**), а также клавиатура с поддержкой **русского и английского ввода** (Win32 Unicode) и быстрых клавиш (`Win`, `Alt+Tab`, `Ctrl+C/V`, `Alt+F4`).
  4. **Макро-пульт (Stream Deck 3×4)**: 12 крупных тактильных кнопок с Haptic-откликом, синхронизируемых с `macros.json` на ПК.
  5. **Подключение**: встроенный QR-сканер (`expo-camera`), ручной ввод IP/порта/PIN и сохранение последнего ПК (`AsyncStorage`) с автопереподключением.

---

## Структура проекта

```text
LegionLink/
├── .github/workflows/
│   └── build-ipa.yml         # Автосборка неподписанного .ipa на macos-latest
├── pc-agent/
│   ├── main.py               # Точка входа (сервер + системный трей)
│   ├── server.py             # FastAPI + WebSocket + PIN-авторизация
│   ├── telemetry.py          # Датчики CPU, GPU, RAM, АКБ, Гц экрана
│   ├── legion_control.py     # LLT CLI (llt.exe) + фолбэк powercfg
│   ├── system_control.py     # Звук (pycaw), медиа, блокировка, сон, таймер
│   ├── macros.py             # Исполнитель макросов из macros.json
│   ├── tray_ui.py            # Иконка трея (pystray) + тёмное окно QR-кода
│   ├── autostart.py          # Автозапуск через реестр Windows
│   ├── config.py             # Конфигурация, PIN-токен, поиск LAN IP
│   ├── macros.json           # Настраиваемые 12 кнопок Stream Deck
│   ├── requirements.txt      # Зависимости Python
│   └── build_exe.bat         # Сборка автономного LegionLink.exe
└── ios-app/
    ├── App.tsx               # Корневой компонент и нижняя навигация
    ├── app.json              # Конфиг Expo, bundleIdentifier, разрешения iOS
    ├── package.json          # Зависимости React Native / Expo SDK 52
    ├── assets/               # Иконки и splash-экран в стиле Legion
    └── src/
        ├── theme.ts          # Палитра и стили режимов Legion
        ├── types.ts          # Типы телеметрии и команд
        ├── context/          # WebSocket-клиент + AsyncStorage
        ├── components/       # CircularGauge, ProgressBar, StatusBadge, Toast
        └── screens/          # Connect, Dashboard, Control, MacroDeck
```

---

## Часть 1. Запуск ПК-сервера на Windows

### Требования
- Windows 10 / 11 (x64)
- **Python 3.10+** (при установке отметьте *Add Python to PATH*)
- *(Рекомендуется)* **[Lenovo Legion Toolkit (LLT)](https://github.com/BartoszCichecki/LenovoLegionToolkit)** — для нативного переключения режимов *Quiet / Balance / Performance* и *Conservation Mode (80%)*:
  1. Откройте **Lenovo Legion Toolkit** → **Настройки (Settings)** → **Интеграция (Integration)**.
  2. Включите пункт **CLI** (и при желании добавьте папку LLT в `PATH` — LegionLink также ищет `llt.exe` автоматически).
  3. Оставьте LLT запущенным в фоне (в трее).
- *(Рекомендуется для температуры Intel Core Ultra 9 275HX)* **[LibreHardwareMonitor](https://github.com/LibreHardwareMonitor/LibreHardwareMonitor)**:
  - Запустите от имени администратора (можно свернуть в трей). LegionLink автоматически считает температуру CPU Package через WMI (`root\LibreHardwareMonitor`) или встроенный HTTP-сервер (`Options → Remote Web Server → Run`, порт `8085`).

### Быстрый запуск из исходников

```powershell
cd pc-agent
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python main.py
```

При первом запуске:
1. В папке `pc-agent` (или `%APPDATA%\LegionLink` при запуске `.exe`) создастся `config.json` со случайным **6-значным PIN-токеном**.
2. В консоли и в отдельном тёмном окне появится **QR-код подключения** с локальным IP, портом `8765` и PIN-кодом.
3. В системном трее Windows появится иконка **LegionLink**.

### Открытие порта в Брандмауэре Windows (если iPhone не видит ПК)
Выполните в PowerShell **от имени администратора** один раз:

```powershell
New-NetFirewallRule -DisplayName "LegionLink PC Agent" -Direction Inbound -Protocol TCP -LocalPort 8765 -Action Allow -Profile Private
```
> Убедитесь, что ПК и iPhone находятся в **одной Wi-Fi сети** (и профиль сети Windows установлен как **Частная / Private**).

### Сборка в один `.exe` файл (без консольного окна)
Просто запустите двойным кликом или из терминала:

```bat
cd pc-agent
build_exe.bat
```

Скрипт создаст `.venv`, установит зависимости, сгенерирует иконку и соберёт автономный файл:
```text
pc-agent\dist\LegionLink.exe
```
После запуска `LegionLink.exe` вы можете включить **«Автозапуск»** прямо в меню иконки в трее Windows.

---

## Часть 2. Настройка макросов (`macros.json`)

Нажмите правой кнопкой по иконке **LegionLink** в трее → **«Открыть macros.json»**. После сохранения файла нажмите кнопку обновления **↻** на экране «Макросы» в iPhone — сетка обновится без перезапуска сервера.

Пример записи в `macros.json`:
```json
{
  "id": "blender",
  "label": "Blender",
  "subtitle": "3D-редактор",
  "icon": "layers-outline",
  "color": "#FF7A00",
  "type": "app",
  "app_key": "blender",
  "path": ""
}
```
Поддерживаемые типы (`type`):
- `"app"` — запуск программы (`app_key`: `roblox_studio`, `blender`, `discord`, `steam`, `explorer`, `taskmgr` или свой точный путь в `"path": "C:\\Path\\To\\App.exe"`).
- `"hotkey"` — комбинация клавиш (`"keys": ["ctrl", "shift", "esc"]`, `["win", "shift", "s"]` и т.д.).
- `"screenshot"` — снимок экрана (`"mode": "save"` сохраняет PNG в `Pictures\LegionLink`, `"mode": "snip"` открывает Ножницы `Win+Shift+S`).
- `"url"` — открытие ссылки в браузере (`"url": "https://..."`).

---

## Часть 3. Автоматическая сборка `.ipa` без Mac (GitHub Actions)

Проект полностью настроен для облачной сборки неподписанного `.ipa` на серверах GitHub (`macos-latest`, `CODE_SIGNING_ALLOWED=NO`).

### Шаг 1. Загрузите проект в GitHub
1. Создайте репозиторий на GitHub (публичный или приватный).
2. Отправьте код в ветку `main`:
   ```bash
   git init
   git add .
   git commit -m "Initial LegionLink project"
   git branch -M main
   git remote add origin https://github.com/<ВАШ_НИК>/LegionLink.git
   git push -u origin main
   ```

### Шаг 2. Дождитесь сборки и скачайте `.ipa`
1. Откройте на GitHub вкладку **Actions** → workflow **Build Unsigned iOS IPA (LegionLink)**.
   - Сборка запускается автоматически при пуше изменений в `ios-app/`, либо вручную кнопкой **Run workflow**.
2. Через ~5–8 минут откройте завершённый запуск и внизу в разделе **Artifacts** скачайте архив **`LegionLink-unsigned-ipa`**.
3. Распакуйте ZIP-архив — внутри находится готовый файл **`LegionLink-unsigned.ipa`**.

### Шаг 3. Установка `.ipa` на iPhone
Передайте `LegionLink-unsigned.ipa` на iPhone (AirDrop / iCloud Drive / Telegram «Избранное» / Файлы) и установите одним из способов:
- **SideStore** *(рекомендуется — обновление подписи прямо на iPhone по Wi-Fi без ПК)*: откройте `SideStore` → **My Apps** → `+` → выберите `LegionLink-unsigned.ipa`.
- **AltStore**: подключите iPhone к ПК с запущенным AltServer → откройте `AltStore` → **My Apps** → `+` → выберите `LegionLink-unsigned.ipa`.
- **TrollStore** *(для поддерживаемых версий iOS)*: откройте `.ipa` в TrollStore — приложение установится навсегда без переподписи каждые 7 дней.

> **Важно при первом запуске на iPhone:** разрешите доступ к **Локальной сети** (*Local Network*) и **Камере** (для сканирования QR-кода).

---

## Часть 3.5. Автоматическая сборка `.apk` для Android (GitHub Actions)

Тот же мобильный клиент (`ios-app/`) полностью адаптирован под **Android** (включая `usesCleartextTraffic` для локального Wi-Fi, разрешения камеры/галереи/вибрации, 30–45 FPS удалённый экран, список ПК и конструктор макросов).

1. После пуша через `push_to_github.bat` на GitHub Actions автоматически запускается workflow **Build Android APK (LegionLink)** (на `ubuntu-latest`, собирается за ~4–6 минут).
2. Откройте вкладку **Actions** → **Build Android APK (LegionLink)** → внизу в **Artifacts** скачайте **`LegionLink-Android-apk`** и распакуйте ZIP.
3. Перекиньте **`LegionLink-Android.apk`** на Android-смартфон и откройте его — приложение установится в 1 нажатие (без переподписи каждые 7 дней!).

---

## Часть 4. Компактное приложение для Apple Watch (`watch-app/` и `/watch`)

В проекте есть **два способа** управлять ноутбуком с Apple Watch:

### Способ 1 — Мгновенный запуск БЕЗ Mac и Xcode (через встроенный `/watch`)
Так как Apple ограничивает sideload watchOS-приложений через SideStore/AltStore (без Mac с Xcode часы не принимают неподписанные watchOS `.ipa`), в **`LegionLink.exe`** встроен отдельный компактный OLED-интерфейс для Apple Watch по адресу **`/watch`**:
1. Отправьте себе в **iMessage / Почту / Telegram** ссылку (с вашим Cloudflare-адресом или локальным IP):
   ```text
   https://<ВАШ_CLOUDFLARE_АДРЕС>/watch?token=<ВАШ_PIN>
   ```
   *(или по домашнему Wi-Fi: `http://192.168.0.13:8765/watch?token=<ВАШ_PIN>`)*
2. Откройте сообщение на **Apple Watch** и нажмите на ссылку — откроется компактный чёрный OLED-пульт: датчики CPU/GPU/ОЗУ/АКБ/Гц, режимы `Тихий / Баланс / Турбо`, `АКБ 80%`, громкость, медиа, блокировка/сон и макросы!

### Способ 2 — Нативное SwiftUI-приложение `watchOS 10+` (`watch-app/`)
- Исходники на чистом **SwiftUI** (`watch-app/Sources/`) с поддержкой **Digital Crown для плавной регулировки громкости ПК**, тактильного отклика часов (Haptics), круговых датчиков `Gauge`, автоматического переключения Wi-Fi ↔ Интернет (Cloudflare) и синхронизации макросов.
- Готовый workflow **`.github/workflows/build-watch.yml`** собирает `LegionLinkWatch-unsigned.ipa` на `macos-latest` через `XcodeGen` + `xcodebuild -sdk watchos` (или откройте `watch-app/` через `xcodegen generate` в Xcode на Mac для прямой установки на Apple Watch).

---

## Подключение iPhone к ноутбуку
1. Запустите `LegionLink` на ноутбуке и откройте **QR-код** через иконку в трее.
2. Запустите **LegionLink** на iPhone → вкладка **ПК** → наведите камеру на QR-код.
3. Приложение сохранит профиль ПК в `AsyncStorage` и в дальнейшем будет подключаться автоматически при открытии.

---

## Устранение неполадок

| Проблема | Решение |
| :--- | :--- |
| **iPhone не подключается к ПК** | Проверьте, что ПК и iPhone в одной Wi-Fi сети, отключён VPN на телефоне, и добавлено правило Брандмауэра Windows для TCP порта `8765`. |
| **Температура CPU показывает `—`** | На новых процессорах Intel Core Ultra Windows скрывает датчики без драйвера ядра. Запустите **LibreHardwareMonitor** от имени администратора (сверните в трей) — температура появится автоматически. |
| **Conservation Mode недоступен** | Установите **Lenovo Legion Toolkit**, включите `Settings → Integration → CLI` и оставьте LLT работать в трее. |
| **GPU показывает `SLEEP / HYBRID iGPU`** | Это нормально в режиме Hybrid/iGPU-Only, когда дискретная RTX 5070 полностью отключена ради экономии батареи. Как только запустится игра/Blender, датчики RTX 5070 сразу активируются. |
