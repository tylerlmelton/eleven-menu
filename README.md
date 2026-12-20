# Eleven Menu (`eleven-menu@tylerlmelton`)

A Windows 11 / ArcMenu Eleven-style application launcher applet for the **Cinnamon** desktop environment.

## Screenshots

### Centered Layout (Windows 11 Style)
![Eleven Menu centered layout](screenshots/screenshot3.png)

### Left-Aligned Layout & All Apps View
| Pinned & Recommended (Left-Aligned) | All Apps (with Edge Fade) |
| --- | --- |
| ![Eleven Menu left-aligned home view](screenshots/screenshot1.png) | ![Eleven Menu All Apps view](screenshots/screenshot2.png) |

## Features

- **Windows 11 Start Layout:** Pinned apps grid (synced with Cinnamon favorites), Recent files & Recommended apps, and an alphabetical **All apps** view with optional top/bottom edge fade.
- **Fluent Panel Button & Floating Popup:** Auto-detects light/dark Cinnamon themes for the rounded Fluent panel highlight with click press-bounce animation, and floats `6px` off the panel with rounded corners while preserving your active Cinnamon theme's opaque menu surface.
- **Instant Search & Built-In Calculator:** Search installed apps by name, description, or desktop ID, or type math expressions directly into the search bar (`200 + 15%`, `20% of 150`, `sqrt(144) * 3`, `5!`, `sin(pi / 2)`, `=42`, etc.) and click or press **Enter** to copy the result to your clipboard.
- **Touchscreen & Pointer Drag Scrolling:** Drag directly on app rows in **All apps** or search results with smooth kinetic momentum scrolling alongside standard scrollbar and wheel scrolling.
- **Taskbar Pinning Compatibility:** Right-click any app to **Pin/Unpin from Start**, **Add/Remove from Panel** (works with `fluent-window-list@tylerlmelton`, Cinnamon's default `grouped-window-list@cinnamon.org`, and standard `panellauncher` applets), **Add to Desktop**, **Run with Dedicated GPU** (when supported), or **Uninstall**.
- **Customizable Footer & Auto-Detected Preferred Terminal:** Includes user account/administration shortcut, customizable quick-action buttons with a built-in GTK app picker, a power menu (Lock, Suspend, Restart, Log Out, Shut Down), and an auto-detected **Preferred Terminal** button that follows **System Settings → Preferred Applications** live.
- **Customizable Panel Icon & Positioning:** Includes a visual icon grid picker with bundled distro & launcher icons, custom icon size/label options, configurable menu height, popup alignment (`Follow Panel Icon`, `Screen Left`, `Screen Center`, `Screen Right` + horizontal offset), and customizable panel right-click menu entries.

## Requirements

- Cinnamon desktop environment (Linux Mint or other Cinnamon distros)
- Python 3 with GTK 3 / PyGObject (`python3-gi`, `gir1.2-gtk-3.0`) — optional, used by the Settings app picker and icon grid picker dialogs

## Installation

Clone the repository and run `install.sh` (or copy the folder directly to `~/.local/share/cinnamon/applets/eleven-menu@tylerlmelton`):

```bash
git clone https://github.com/tylerlmelton/eleven-menu.git
cd eleven-menu
chmod +x install.sh
./install.sh
```

Then open **System Settings → Applets**, find **Eleven Menu**, and add it to your panel.

## Debugging

- Open Looking Glass: `Super+L` (or `Alt+F2` → `lg`) → **Log** tab
- Watch session logs: `tail -f ~/.xsession-errors`
- Reload Cinnamon on X11: `Alt+F2` → `r` → `Enter`

## License

Licensed under the [GNU General Public License v3.0](LICENSE). Bundled distribution logos in `icons/` remain trademarks of their respective projects.
