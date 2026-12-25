# VoxFlow для Windows (сборка .exe и запуск)

## Вариант 1: Без установки Node.js (рекомендуется)
Скачайте оба файла прямо из вкладки **Windows** внутри приложения (`VoxFlow-Windows.ps1` и `Start-VoxFlow.bat`) в одну папку и запустите `Start-VoxFlow.bat`.
- Использует встроенный в Windows 10/11 PowerShell + `.NET` + Microsoft Edge в режиме окна приложения (`--app`).
- Перехватывает **`Ctrl + Win`** глобально во всех программах Windows (Telegram, Word, VS Code, браузер) и подавляет меню «Пуск».
- Автоматически вставляет надиктованный текст в активное окно (`Ctrl + V`).

## Вариант 2: Сборка отдельного `.exe` через Electron
1. Установите Node.js 20+ на Windows.
2. Перейдите в папку `electron/`:
   ```bash
   cd electron
   npm install
   ```
3. Задайте адрес вашего сервера (или локального запуска):
   ```powershell
   $env:VOXFLOW_URL="https://ваш-адрес-приложения/?desktop=1"
   npm start
   ```
4. Для сборки `.exe` установщика и portable-версии:
   ```bash
   npm run build:win
   ```
   Готовый `VoxFlow Setup.exe` появится в `electron/dist/`.
