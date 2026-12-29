const Applet = imports.ui.applet;
const AppletManager = imports.ui.appletManager;
const Main = imports.ui.main;
const PopupMenu = imports.ui.popupMenu;
const AppFavorites = imports.ui.appFavorites;
const Tooltips = imports.ui.tooltips;
const Settings = imports.ui.settings;
const Cinnamon = imports.gi.Cinnamon;
const CMenu = imports.gi.CMenu;
const St = imports.gi.St;
const Clutter = imports.gi.Clutter;
const Meta = imports.gi.Meta;
const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const Gtk = imports.gi.Gtk;
const ByteArray = imports.byteArray;

const MODERN_SETTINGS_MAIN_PATH = "/usr/share/cinnamon-settings-modern/main.py";

class ElevenMenuApplet extends Applet.TextIconApplet {
    constructor(metadata, orientation, panelHeight, instanceId) {
        super(orientation, panelHeight, instanceId);
        this._appletPath = metadata.path;
        this._instanceId = instanceId;
        this._willUnmount = false;
        this._pressBounceTimeoutId = 0;

        this.setAllowedLayout(Applet.AllowedLayout.BOTH);
        this.set_applet_tooltip("Applications");
        this._initFluentPanelButton(orientation);

        this.settings = new Settings.AppletSettings(this, metadata.uuid, instanceId);
        this.settings.bind("menu-icon", "menuIcon", () => this._updatePanelAppearance());
        this.settings.bind("panel-icon-preset", "panelIconPreset", () => this._updatePanelAppearance());
this.settings.bind("menu-icon-size", "menuIconSize", () => this._updatePanelAppearance());
        this.settings.bind("pinned-icon-size", "pinnedIconSize", this._refreshCurrentView);
        this.settings.bind("all-apps-icon-size", "allAppsIconSize", this._refreshCurrentView);
        this.settings.bind("all-apps-edge-fade", "allAppsEdgeFade", this._updateAllAppsEdgeFade);
        this.settings.bind("menu-label", "menuLabel", () => this._updatePanelAppearance());
        this.settings.bind("menu-position", "menuPosition", this._syncMenuAnchor);
        this.settings.bind("menu-offset-x", "menuOffsetX", this._syncMenuAnchor);
        this.settings.bind("scroll-height", "scrollHeight", this._updateScrollHeight);
        this.settings.bind("show-places", "showPlaces", this._updatePlacesVisibility);
        this.settings.bind("show-preferred-terminal", "showPreferredTerminal", () => this._rebuildFooterButtons());
        this.settings.bind("footer-quick-items", "footerQuickItems", this._rebuildFooterButtons);
        this.settings.bind("overlay-key", "overlayKey", this._updateKeybinding);
        this.settings.bind("show-menu-editor", "showMenuEditor", this._rebuildPanelContextMenu);
        this.settings.bind("custom-context-items", "customContextItems", this._rebuildPanelContextMenu);

        this._updatePanelAppearance();

        this._customPanelMenuItems = [];
        this._rebuildPanelContextMenu();

        this.menuManager = new PopupMenu.PopupMenuManager(this);
        this.menu = new Applet.AppletPopupMenu(this, orientation);
        this.menuManager.addMenu(this.menu);
        this._updatePanelButtonTheme();

        this.appSys = Cinnamon.AppSystem.get_default();
        this.favorites = AppFavorites.getAppFavorites();
        this.recentManager = Gtk.RecentManager.get_default();

        this._allApps = [];
        this._modernSettings = [];
        this._modernSettingsMtime = 0;
        this._navItems = [];
        this._navCols = 1;
        this._viewMode = "home";
        this._contextMenuActor = null;
        this._calcResult = null;
        this._calcHintLabel = null;
        this._calcCopyTimeoutId = 0;
        this._touchScroll = {
            active: false,
            dragging: false,
            startX: 0,
            startY: 0,
            lastY: 0,
            lastTime: 0,
            velocity: 0,
            inertiaId: 0,
            suppressClickUntil: 0
        };

        this._terminalSettings = null;
        this._terminalExecChangedId = 0;
        try {
            let schemaSource = Gio.SettingsSchemaSource.get_default();
            if (schemaSource && schemaSource.lookup("org.cinnamon.desktop.default-applications.terminal", true)) {
                this._terminalSettings = new Gio.Settings({
                    schema_id: "org.cinnamon.desktop.default-applications.terminal"
                });
                this._terminalExecChangedId = this._terminalSettings.connect(
                    "changed::exec",
                    () => this._rebuildFooterButtons()
                );
            }
        } catch (e) {
            this._terminalSettings = null;
        }

        this._buildUI();
        this._loadApplications();
        this._loadModernSettingsIndex();
        this._renderHomeView();
        this._updateKeybinding();

        this._appsChangedId = this.appSys.connect('installed-changed', () => {
            this._loadApplications();
            this._loadModernSettingsIndex();
            this._refreshCurrentView();
        });
        this._favChangedId = this.favorites.connect('changed', () => {
            this._refreshCurrentView();
        });


        this.menu.actor.connect('notify::allocation', () => {
            if (this.menu.isOpen) {
                this._syncMenuAnchor();
            }
        });

        this.menu.connect('open-state-changed', (menu, isOpen) => {
            this._closeContextMenu();
            this._stopTouchInertia();
            this._resetTouchScroll();
            if (this.actor && !this.actor.is_finalized()) {
                if (isOpen) {
                    this.actor.add_style_class_name('eleven-panel-open');
                } else {
                    this.actor.remove_style_class_name('eleven-panel-open');
                }
            }
            if (isOpen) {
                this._searchEntry.set_text("");
                this._viewMode = "home";
                this._renderHomeView();
                this._syncMenuAnchor();
                GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                    this._syncMenuAnchor();
                    return GLib.SOURCE_REMOVE;
                });
                        global.stage.set_key_focus(this._searchEntry);
            }
        });
    }

    _initFluentPanelButton(orientation) {
        let isVertical = (orientation === St.Side.LEFT || orientation === St.Side.RIGHT);
        this.actor.set_style_class_name(isVertical ? 'eleven-panel-slot vertical' : 'eleven-panel-slot');

        this._panelTile = new St.BoxLayout({
            style_class: 'eleven-panel-tile',
            vertical: isVertical,
            x_expand: true,
            y_expand: true
        });

        if (this._applet_icon_box && this._applet_icon_box.get_parent() === this.actor) {
            this.actor.remove_child(this._applet_icon_box);
            this._panelTile.add(this._applet_icon_box, {
                x_align: St.Align.MIDDLE,
                y_align: St.Align.MIDDLE,
                x_fill: false,
                y_fill: false
            });
        }
        if (this._layoutBin && this._layoutBin.get_parent() === this.actor) {
            this.actor.remove_child(this._layoutBin);
            this._panelTile.add(this._layoutBin, {
                x_align: St.Align.MIDDLE,
                y_align: St.Align.MIDDLE,
                x_fill: false,
                y_fill: false
            });
        }

        this.actor.add(this._panelTile, {
            expand: true,
            x_fill: true,
            y_fill: true
        });

        this.actor.connect('button-release-event', () => {
            this._releasePanelPressBounce();
            return Clutter.EVENT_PROPAGATE;
        });
        this.actor.connect('leave-event', () => {
            this._releasePanelPressBounce();
            return Clutter.EVENT_PROPAGATE;
        });

        this._updatePanelButtonTheme();
        this._themeManagerId = Main.themeManager.connect('theme-set', () => this._onPanelThemeChanged());
        this._portalSettings = null;
        this._portalColorSchemeId = 0;
        try {
            let schemaSource = Gio.SettingsSchemaSource.get_default();
            if (schemaSource && schemaSource.lookup('org.x.apps.portal', true)) {
                this._portalSettings = new Gio.Settings({ schema_id: 'org.x.apps.portal' });
                this._portalColorSchemeId = this._portalSettings.connect(
                    'changed::color-scheme',
                    () => this._onPanelThemeChanged()
                );
            }
        } catch (e) {
            this._portalSettings = null;
        }
    }

    _detectPanelIsDark() {
        const getLuminance = (color) =>
            (0.299 * color.red + 0.587 * color.green + 0.114 * color.blue) / 255.0;

        try {
            let panelActor = this.panel ? this.panel.actor : null;
            if (panelActor && panelActor.realized) {
                let bg = panelActor.get_theme_node().get_background_color();
                if (bg && bg.alpha >= 30) {
                    return getLuminance(bg) < 0.5;
                }
            }
        } catch (e) {
            // Fall through to theme probes
        }

        const probeBg = (styleClass) => {
            if (!global.stage) return null;
            let probe = new St.Widget({
                style_class: styleClass,
                reactive: false,
                opacity: 0,
                width: 0,
                height: 0
            });
            try {
                global.stage.add_child(probe);
                probe.ensure_style();
                return probe.get_theme_node().get_background_color();
            } catch (e) {
                return null;
            } finally {
                if (probe.get_parent()) probe.get_parent().remove_child(probe);
                probe.destroy();
            }
        };

        let panelBg = probeBg('panel-bottom');
        if (panelBg && panelBg.alpha >= 30) return getLuminance(panelBg) < 0.5;

        let menuBg = probeBg('menu');
        if (menuBg && menuBg.alpha >= 30) return getLuminance(menuBg) < 0.5;

        try {
            if (this._portalSettings) {
                let scheme = this._portalSettings.get_string('color-scheme');
                if (scheme === 'prefer-dark') return true;
                if (scheme === 'prefer-light') return false;
            }
        } catch (e) {
            // Ignore
        }

        try {
            let themeSettings = new Gio.Settings({ schema_id: 'org.cinnamon.theme' });
            let name = (themeSettings.get_string('name') || '').toLowerCase();
            if (name.includes('dark')) return true;
            if (name.includes('light')) return false;
        } catch (e) {
            // Ignore
        }

        return true;
    }

    _updatePanelButtonTheme() {
        if (!this.actor || this.actor.is_finalized()) return;
        let isDark = this._detectPanelIsDark();
        let themeClass = isDark ? 'eleven-panel-dark' : 'eleven-panel-light';
        this.actor.remove_style_class_name('eleven-panel-dark');
        this.actor.remove_style_class_name('eleven-panel-light');
        this.actor.add_style_class_name(themeClass);
        if (this.menu && typeof this.menu.setCustomStyleClass === "function") {
            this.menu.setCustomStyleClass('eleven-popup-menu');
        }
    }

    _onPanelThemeChanged() {
        this._updatePanelButtonTheme();
        Meta.later_add(Meta.LaterType.BEFORE_REDRAW, () => {
            if (this._willUnmount) return GLib.SOURCE_REMOVE;
            this._updatePanelButtonTheme();
            return GLib.SOURCE_REMOVE;
        });
    }

    _triggerPanelPressBounce() {
        if (!this.actor || this.actor.is_finalized()) return;
        if (this._pressBounceTimeoutId) {
            GLib.source_remove(this._pressBounceTimeoutId);
            this._pressBounceTimeoutId = 0;
        }
        this.actor.add_style_class_name('eleven-panel-pressed');
        if (this._applet_icon_box && !this._applet_icon_box.is_finalized()) {
            this._applet_icon_box.set_pivot_point(0.5, 0.5);
            this._applet_icon_box.remove_all_transitions();
            this._applet_icon_box.ease({
                scale_x: 0.84,
                scale_y: 0.84,
                duration: 75,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD
            });
        }
        // PopupMenuManager may grab the release event when opening the menu; auto-spring back cleanly
        this._pressBounceTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 95, () => {
            this._pressBounceTimeoutId = 0;
            this._releasePanelPressBounce();
            return GLib.SOURCE_REMOVE;
        });
    }

    _releasePanelPressBounce() {
        if (this._pressBounceTimeoutId) {
            GLib.source_remove(this._pressBounceTimeoutId);
            this._pressBounceTimeoutId = 0;
        }
        if (this.actor && !this.actor.is_finalized()) {
            this.actor.remove_style_class_name('eleven-panel-pressed');
        }
        if (this._applet_icon_box && !this._applet_icon_box.is_finalized()) {
            if (this._applet_icon_box.scale_x !== 1.0 || this._applet_icon_box.scale_y !== 1.0) {
                this._applet_icon_box.remove_all_transitions();
                this._applet_icon_box.ease({
                    scale_x: 1.0,
                    scale_y: 1.0,
                    duration: 140,
                    mode: Clutter.AnimationMode.EASE_OUT_BACK
                });
            }
        }
    }

    _onButtonPressEvent(actor, event) {
        if (event.get_button() === 1 && !global.settings.get_boolean('panel-edit-mode')) {
            this._triggerPanelPressBounce();
        }
        return super._onButtonPressEvent(actor, event);
    }

    on_applet_added_to_panel() {
        this._updatePanelButtonTheme();
    }

    on_orientation_changed(orientation) {
        let isVertical = (orientation === St.Side.LEFT || orientation === St.Side.RIGHT);
        if (this._panelTile && !this._panelTile.is_finalized()) {
            this._panelTile.set_vertical(isVertical);
        }
    }

    _closeTaskbarHoverMenus() {
        const taskbarUuids = [
            "fluent-window-list@tylerlmelton",
            "grouped-window-list@cinnamon.org"
        ];
        for (let uuid of taskbarUuids) {
            let instances = AppletManager.getRunningInstancesForUuid(uuid);
            if (!instances) continue;
            for (let inst of instances) {
                try {
                    if (inst && typeof inst.getCurrentWorkspace === "function") {
                        let ws = inst.getCurrentWorkspace();
                        if (ws && typeof ws.closeAllHoverMenus === "function") {
                            ws.closeAllHoverMenus();
                        }
                    }
                } catch (e) {
                    // Ignore
                }
            }
        }
    }

    on_applet_clicked(event) {
        if (!this.menu.isOpen) {
            this._closeTaskbarHoverMenus();
        }
        this._syncMenuAnchor();
        this.menu.toggle();
    }

    on_panel_height_changed() {
        this._updatePanelAppearance();
    }

    _rebuildPanelContextMenu() {
        this._customPanelMenuItems.forEach(item => item.destroy());
        this._customPanelMenuItems = [];

        let insertIndex = 0;
        const addTrackedItem = (item) => {
            this._applet_context_menu.addMenuItem(item, insertIndex);
            this._customPanelMenuItems.push(item);
            insertIndex++;
        };

        if (this.showMenuEditor) {
            let menuEditorItem = new PopupMenu.PopupIconMenuItem(
                "Edit menu",
                "document-edit-symbolic",
                St.IconType.SYMBOLIC
            );
            menuEditorItem.connect('activate', () => {
                Main.Util.spawnCommandLine("cinnamon-menu-editor");
            });
            addTrackedItem(menuEditorItem);
        }

        let runItem = new PopupMenu.PopupIconMenuItem("Run...", "system-run-symbolic", St.IconType.SYMBOLIC);
        runItem.connect("activate", () => {
            if (this.menu && this.menu.isOpen) this.menu.close();
            Main.getRunDialog().open();
        });
        addTrackedItem(runItem);

        let expoItem = new PopupMenu.PopupIconMenuItem("Expo View", "view-grid-symbolic", St.IconType.SYMBOLIC);
        expoItem.connect("activate", () => {
            if (this.menu && this.menu.isOpen) this.menu.close();
            if (!Main.expo.animationInProgress) Main.expo.toggle();
        });
        addTrackedItem(expoItem);

        let scaleItem = new PopupMenu.PopupIconMenuItem("Scale View", "view-restore-symbolic", St.IconType.SYMBOLIC);
        scaleItem.connect("activate", () => {
            if (this.menu && this.menu.isOpen) this.menu.close();
            if (!Main.overview.animationInProgress) Main.overview.toggle();
        });
        addTrackedItem(scaleItem);

        addTrackedItem(new PopupMenu.PopupSeparatorMenuItem());

        let entries = Array.isArray(this.customContextItems) ? this.customContextItems : [];
        let addedCustom = false;

        entries.forEach(entry => {
            if (!entry || !entry.label || !entry.command) return;

            let iconName = (entry.icon || "").trim();
            let item;
            if (iconName.startsWith("/")) {
                item = new PopupMenu.PopupMenuItem(entry.label);
                let gicon = new Gio.FileIcon({ file: Gio.File.new_for_path(iconName) });
                let stIcon = new St.Icon({ gicon: gicon, icon_size: 16 });
                item.addActor(stIcon, { span: 0 });
            } else if (iconName !== "") {
                let iconType = iconName.endsWith("-symbolic")
                    ? St.IconType.SYMBOLIC
                    : St.IconType.FULLCOLOR;
                item = new PopupMenu.PopupIconMenuItem(entry.label, iconName, iconType);
            } else {
                item = new PopupMenu.PopupMenuItem(entry.label);
            }

            let cmd = entry.command;
            item.connect('activate', () => {
                Main.Util.spawnCommandLine(cmd);
            });

            addTrackedItem(item);
            addedCustom = true;
        });

        if (addedCustom) {
            addTrackedItem(new PopupMenu.PopupSeparatorMenuItem());
        }
    }

    _openMenuEditor() {
        Main.Util.spawnCommandLine("cinnamon-menu-editor");
    }

    _openAppPicker() {
        let script = `${this._appletPath}/app-picker.py`;
        Main.Util.spawnCommandLine(`python3 "${script}" "${this._instanceId}" --target custom-context-items`);
    }

    _openFooterAppPicker() {
        let script = `${this._appletPath}/app-picker.py`;
        Main.Util.spawnCommandLine(`python3 "${script}" "${this._instanceId}" --target footer-quick-items`);
    }

    _syncMenuAnchor() {
        if (!this.menu || !this.menu.actor || !this.actor) return;

        let mode = this.menuPosition || "panel-icon";
        let offsetX = Number(this.menuOffsetX) || 0;

        if (mode === "panel-icon" && offsetX === 0) {
            this.menu.actor.translation_x = 0;
            return;
        }

        let monitor = Main.layoutManager.findMonitorForActor(this.actor) || Main.layoutManager.primaryMonitor;
        if (!monitor) return;

        // Reset translation temporarily to read true layout X coordinate
        this.menu.actor.translation_x = 0;
        let [layoutX] = this.menu.actor.get_transformed_position();
        let [, prefW] = this.menu.actor.get_preferred_width(-1);
        let width = this.menu.actor.width > 0 ? this.menu.actor.width : prefW;
        if (!Number.isFinite(layoutX) || !Number.isFinite(width) || width <= 0) return;
        let margin = 8;

        let targetX;
        if (mode === "screen-left") {
            targetX = monitor.x + margin;
        } else if (mode === "screen-center") {
            targetX = monitor.x + Math.round((monitor.width - width) / 2);
        } else if (mode === "screen-right") {
            targetX = monitor.x + monitor.width - width - margin;
        } else {
            targetX = layoutX;
        }

        targetX = Math.max(monitor.x + margin, Math.min(monitor.x + monitor.width - width - margin, targetX + offsetX));
        let deltaX = Math.round(targetX - layoutX);
        if (Number.isFinite(deltaX)) {
            this.menu.actor.translation_x = deltaX;
        }
    }

    _getAppletDir() {
        if (this._appletPath) {
            return this._appletPath;
        }
        if (this.metadata && this.metadata.path) {
            return this.metadata.path;
        }
        let userDir = GLib.get_home_dir() + "/.local/share/cinnamon/applets/eleven-menu@tylerlmelton";
        if (GLib.file_test(userDir, GLib.FileTest.IS_DIR)) {
            return userDir;
        }
        return "/usr/share/cinnamon/applets/eleven-menu@tylerlmelton";
    }

    _openIconGridPicker() {
        let appletDir = this._getAppletDir();
        let scriptPath = `${appletDir}/icon_grid_picker.py`;

        try {
            let proc = Gio.Subprocess.new(
                ["python3", "-u", scriptPath],
                Gio.SubprocessFlags.STDOUT_PIPE
            );
            let stdoutStream = new Gio.DataInputStream({
                base_stream: proc.get_stdout_pipe()
            });
            stdoutStream.read_line_async(GLib.PRIORITY_HIGH, null, (stream, res) => {
                try {
                    let [line] = stream.read_line_finish_utf8(res);
                    let chosen = (line || "").trim();
                    if (chosen) {
                        let fullPath = chosen.includes("/") ? chosen : `${appletDir}/icons/${chosen}`;
                        this.panelIconPreset = chosen;
                        this.menuIcon = fullPath;
                        this._updatePanelAppearance();
                        GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                            this.settings.setValue("panel-icon-preset", chosen);
                            this.settings.setValue("menu-icon", fullPath);
                            return GLib.SOURCE_REMOVE;
                        });
                    }
                } catch (e) {
                    global.logError("Eleven Menu icon picker read error: " + e);
                }
            });
        } catch (e) {
            global.logError("Eleven Menu icon picker spawn error: " + e);
        }
    }

    _hideScrollbarTrough(scrollView) {
        if (!scrollView || !scrollView.get_vscroll_bar) return;
        let vbar = scrollView.get_vscroll_bar();
        if (!vbar) return;
        let clearStyle = "background-color: transparent; background-gradient-direction: none; background-image: none; border: none; border-image: none; box-shadow: none;";
        vbar.set_style(clearStyle);
        let trough = vbar.get_first_child ? vbar.get_first_child() : null;
        while (trough) {
            if (trough.get_name && trough.get_name() === "trough") {
                trough.set_style(clearStyle);
            }
            trough = trough.get_next_sibling ? trough.get_next_sibling() : null;
        }
    }

    _updatePanelAppearance() {
        let appletDir = this._getAppletDir();
        let defaultIcon = `${appletDir}/icons/icon-app-launcher-symbolic.svg`;

        let preset = (this.panelIconPreset || "").trim();
        if (preset && preset !== "custom") {
            let presetPath = preset.includes("/") ? preset : `${appletDir}/icons/${preset}`;
            if (GLib.file_test(presetPath, GLib.FileTest.EXISTS)) {
                if (presetPath.endsWith("-symbolic.svg")) {
                    this.set_applet_icon_symbolic_path(presetPath);
                } else {
                    this.set_applet_icon_path(presetPath);
                }
                if (this._applet_icon) {
                    let customSize = Number(this.menuIconSize);
                    this._applet_icon.set_icon_size(customSize > 0 ? customSize : this.getPanelIconSize(St.IconType.SYMBOLIC));
                }
                this.set_applet_label((this.menuLabel || "").trim());
                return;
            }
        }

        let candidates = [this.menuIcon, this.menuPosition, this.footerQuickItems, this.overlayKey, this.customContextItems];
        let rawIcon = "";
        for (let c of candidates) {
            if (typeof c === "string" && c.trim().length > 0) {
                let val = c.trim();
                if (val.startsWith("file://")) {
                    val = GLib.filename_from_uri(val)[0] || "";
                }
                let isPath = val.includes("/") && GLib.file_test(val, GLib.FileTest.EXISTS);
                let isBundled = !val.includes("/") && GLib.file_test(`${appletDir}/icons/${val}`, GLib.FileTest.EXISTS);
                let isThemeIcon = !val.includes("/") && Gtk.IconTheme.get_default().has_icon(val);
                if (isPath || isBundled || isThemeIcon) {
                    rawIcon = val;
                    break;
                }
            }
        }

        if (!rawIcon) {
            if (GLib.file_test(defaultIcon, GLib.FileTest.EXISTS)) {
                this.set_applet_icon_symbolic_path(defaultIcon);
            } else {
                this.set_applet_icon_symbolic_name("view-app-grid-symbolic");
            }
        } else if (rawIcon.includes("/")) {
            if (rawIcon.endsWith("-symbolic.svg")) {
                this.set_applet_icon_symbolic_path(rawIcon);
            } else {
                this.set_applet_icon_path(rawIcon);
            }
        } else if (GLib.file_test(`${appletDir}/icons/${rawIcon}`, GLib.FileTest.EXISTS)) {
            let bundled = `${appletDir}/icons/${rawIcon}`;
            if (bundled.endsWith("-symbolic.svg")) {
                this.set_applet_icon_symbolic_path(bundled);
            } else {
                this.set_applet_icon_path(bundled);
            }
        } else if (rawIcon.endsWith("-symbolic")) {
            this.set_applet_icon_symbolic_name(rawIcon);
        } else {
            this.set_applet_icon_name(rawIcon);
        }

        let customSize = Number(this.menuIconSize);
        if (this._applet_icon) {
            if (customSize > 0) {
                this._applet_icon.set_icon_size(customSize);
            } else {
                this._applet_icon.set_icon_size(this.getPanelIconSize(St.IconType.SYMBOLIC));
            }
        }

        let label = (this.menuLabel || "").trim();
        this.set_applet_label(label);
    }

    _updateSearchAccent() {
        if (!this._searchEntry) return;

        let cTheme = (this._cinnamonThemeSettings.get_string("name") || "").toLowerCase();
        let gTheme = (this._gtkThemeSettings.get_string("gtk-theme") || "").toLowerCase();
        let combined = `${cTheme} ${gTheme}`;

        let accentMap = [
            ["aqua",   "#1f9ede"],
            ["blue",   "#3584e4"],
            ["brown",  "#aa876a"],
            ["grey",   "#70737a"],
            ["gray",   "#70737a"],
            ["orange", "#ff7139"],
            ["pink",   "#e54980"],
            ["purple", "#8c5dd9"],
            ["red",    "#e82127"],
            ["sand",   "#c5a06b"],
            ["teal",   "#199ca8"],
            ["yellow", "#e5a50a"],
            ["green",  "#35a854"],
            ["mint",   "#35a854"]
        ];

        let accent = "#3584e4";
        for (let [key, hex] of accentMap) {
            if (combined.includes(key)) {
                accent = hex;
                break;
            }
        }

        this._searchEntry.set_style(`border: 2px solid ${accent};`);
    }

    _updateAllAppsEdgeFade() {
        if (!this._scrollView || !this._contentBox) return;
        let sb = this._scrollView.get_vscroll_bar();
        if (sb) sb.set_opacity(255);

        if (this._viewMode !== "all") return;

        if (!this.allAppsEdgeFade) {
            this._contentBox.get_children().forEach(child => child.set_opacity(255));
            return;
        }

        let [, viewTop] = this._scrollView.get_transformed_position();
        let [, viewHeight] = this._scrollView.get_transformed_size();
        if (!viewHeight || viewHeight <= 0) return;

        let viewBottom = viewTop + viewHeight;
        let children = this._contentBox.get_children();
        if (children.length === 0) return;

        let [, firstY] = children[0].get_transformed_position();
        let [, lastY] = children[children.length - 1].get_transformed_position();
        let [, lastH] = children[children.length - 1].get_transformed_size();

        let scrolledFromTop = firstY < (viewTop - 2);
        let moreBelow = (lastY + lastH) > (viewBottom + 2);
        let fadeZone = 76;

        for (let i = 0; i < children.length; i++) {
            let child = children[i];
            let [, itemTop] = child.get_transformed_position();
            let [, itemH] = child.get_transformed_size();
            let itemBottom = itemTop + itemH;
            let itemCenter = itemTop + (itemH * 0.5);

            if (itemBottom <= viewTop || itemTop >= viewBottom) {
                child.set_opacity(0);
                continue;
            }

            let factor = 1.0;

            if (scrolledFromTop && itemTop < viewTop + fadeZone) {
                let dist = Math.max(0, itemCenter - viewTop);
                factor = Math.min(factor, dist / fadeZone);
            }

            if (moreBelow && itemBottom > viewBottom - fadeZone) {
                let dist = Math.max(0, viewBottom - itemCenter);
                factor = Math.min(factor, dist / fadeZone);
            }

            let clamped = Math.max(0, Math.min(1, factor));
            let softened = Math.pow(clamped, 1.35);
            let opacity = Math.round(25 + softened * 230);
            child.set_opacity(opacity);
        }
    }

    _updateScrollHeight() {
        if (this._scrollView) {
            let h = this.scrollHeight || 420;
            this._scrollView.set_height(h);
            this._scrollView.set_style(`min-height: ${h}px; max-height: ${h}px;`);
        }
    }

    _updatePlacesVisibility() {
        if (this._placesBox) {
            this._placesBox.visible = Boolean(this.showPlaces);
        }
    }

    _updateKeybinding() {
        Main.keybindingManager.removeHotKey("eleven-menu-toggle");
        if (this.overlayKey && this.overlayKey !== "") {
            Main.keybindingManager.addHotKey(
                "eleven-menu-toggle",
                this.overlayKey,
                () => {
                    if (!Main.overview.visible && !Main.expo.visible) {
                        if (!this.menu.isOpen) {
                            this._closeTaskbarHoverMenus();
                        }
                        this.menu.toggle();
                    }
                }
            );
        }
    }

    _buildUI() {
        let section = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(section);

        this._menuContainer = new St.Widget({
            layout_manager: new Clutter.FixedLayout(),
            reactive: true
        });
        section.actor.add_actor(this._menuContainer);

        this._mainBox = new St.BoxLayout({
            vertical: true,
            style_class: 'eleven-main-box',
            reactive: true
        });
        this._menuContainer.add_actor(this._mainBox);

        this._mainBox.connect('button-press-event', (actor, event) => {
            if (this._contextMenuActor && event.get_button() === 1) {
                this._closeContextMenu();
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._mainBox.connect('key-press-event', (actor, event) => this._onMenuKeyPress(event));

        let searchBox = new St.BoxLayout({ style_class: 'eleven-search-box' });
        this._searchEntry = new St.Entry({
            hint_text: "Type here to search...",
            track_hover: true,
            can_focus: true,
            style_class: 'eleven-search-entry'
        });
        this._searchEntry.set_x_expand(true);

        let searchIcon = new St.Icon({
            icon_name: 'edit-find-symbolic',
            icon_type: St.IconType.SYMBOLIC,
            icon_size: 16
        });
        this._searchEntry.set_primary_icon(searchIcon);

        this._clearIcon = new St.Icon({
            icon_name: 'edit-clear-symbolic',
            icon_type: St.IconType.SYMBOLIC,
            icon_size: 16
        });
        this._clearIcon.hide();
        this._searchEntry.set_secondary_icon(this._clearIcon);

        this._searchEntry.connect('secondary-icon-clicked', () => {
            this._searchEntry.set_text("");
            global.stage.set_key_focus(this._searchEntry);
        });

        this._searchEntry.clutter_text.connect('text-changed', () => {
            this._closeContextMenu();
            let rawText = this._searchEntry.get_text();
            if (rawText.length > 0) {
                this._clearIcon.show();
            } else {
                this._clearIcon.hide();
            }

            let query = rawText.trim();
            if (query.length > 0) {
                this._viewMode = "search";
                this._renderSearchView(query);
            } else {
                this._viewMode = "home";
                this._renderHomeView();
            }
        });

        this._searchEntry.clutter_text.connect('activate', () => {
            if (this._viewMode === "search") {
                if (this._calcResult) {
                    this._copyCalcResult();
                    return;
                }
                if (this._topSearchResult) {
                    if (this._topSearchResult.type === "setting") {
                        this._launchSetting(this._topSearchResult.setting);
                    } else {
                        this._launchApp(this._topSearchResult.app);
                    }
                }
            }
        });

        this._searchEntry.clutter_text.connect('key-press-event', (actor, event) => {
            let symbol = event.get_key_symbol();
            if (symbol === Clutter.KEY_Down && this._navItems.length > 0) {
                global.stage.set_key_focus(this._navItems[0]);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        searchBox.add_actor(this._searchEntry);
        this._mainBox.add_actor(searchBox);

        this._cinnamonThemeSettings = new Gio.Settings({ schema_id: "org.cinnamon.theme" });
        this._gtkThemeSettings = new Gio.Settings({ schema_id: "org.cinnamon.desktop.interface" });
        this._cinnamonThemeId = this._cinnamonThemeSettings.connect("changed::name", () => this._updateSearchAccent());
        this._gtkThemeId = this._gtkThemeSettings.connect("changed::gtk-theme", () => this._updateSearchAccent());
        this._updateSearchAccent();

        this._stickyHeaderBox = new St.BoxLayout({ vertical: true });
        this._mainBox.add_actor(this._stickyHeaderBox);

        this._scrollView = new St.ScrollView({
            style_class: 'eleven-scroll-view',
            x_fill: true,
            y_fill: true
        });
        this._hideScrollbarTrough(this._scrollView);
        if (typeof this._scrollView.set_overlay_scrollbars === "function") {
            this._scrollView.set_overlay_scrollbars(false);
        }
        let h = this.scrollHeight || 420;
        this._scrollView.set_height(h);
        this._scrollView.set_style(`min-height: ${h}px; max-height: ${h}px;`);
        this._scrollView.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC);

        let vAdj = this._scrollView.get_vscroll_bar().get_adjustment();
        vAdj.connect('notify::value', () => {
            this._closeContextMenu();
            this._updateAllAppsEdgeFade();
        });
        vAdj.connect('notify::page-size', () => this._updateAllAppsEdgeFade());

        this._contentBox = new St.BoxLayout({ vertical: true });
        this._scrollView.add_actor(this._contentBox);
        this._mainBox.add_actor(this._scrollView);

        let footer = new St.BoxLayout({ style_class: 'eleven-footer' });

        let userBtn = new St.Button({
            style_class: 'eleven-footer-button eleven-user-button',
            reactive: true,
            can_focus: true,
            x_align: St.Align.START
        });
        let userBox = new St.BoxLayout({ style_class: 'eleven-user-box' });
        let userIcon = new St.Icon({
            icon_name: 'avatar-default-symbolic',
            icon_type: St.IconType.SYMBOLIC,
            icon_size: 22
        });
        let userName = new St.Label({
            text: GLib.get_real_name() || GLib.get_user_name(),
            y_align: Clutter.ActorAlign.CENTER
        });
        userBox.add_actor(userIcon);
        userBox.add_actor(userName);
        userBtn.set_child(userBox);

        new Tooltips.Tooltip(userBtn, "Account & System Administration");
        userBtn.connect('clicked', () => {
            this.menu.close();
            let sysAdmApp = this.appSys.lookup_app("mintsysadm.desktop");
            if (sysAdmApp) {
                sysAdmApp.open_new_window(-1);
            } else if (GLib.find_program_in_path("mintsysadm")) {
                let display = GLib.getenv("DISPLAY") || ":0";
                let xauth = GLib.getenv("XAUTHORITY") || `${GLib.get_home_dir()}/.Xauthority`;
                Main.Util.spawnCommandLine(`pkexec env DISPLAY=${display} XAUTHORITY=${xauth} mintsysadm`);
            } else {
                Main.Util.spawnCommandLine("cinnamon-settings user");
            }
        });

        let userContainer = new St.BoxLayout();
        userContainer.set_x_expand(true);
        userContainer.add_actor(userBtn);
        footer.add_actor(userContainer);

        this._placesBox = new St.BoxLayout({ style_class: 'eleven-places-box' });
        this._placesBox.set_style("margin-right: 12px;");
        this._rebuildFooterButtons();
        this._updatePlacesVisibility();
        footer.add_actor(this._placesBox);

        let powerBox = new St.BoxLayout({ style_class: 'eleven-power-box' });
        this._powerBtn = new St.Button({
            style_class: 'eleven-footer-button',
            reactive: true,
            can_focus: true
        });
        this._powerBtn.set_child(new St.Icon({
            icon_name: 'system-shutdown-symbolic',
            icon_type: St.IconType.SYMBOLIC,
            icon_size: 16
        }));
        new Tooltips.Tooltip(this._powerBtn, "Power");
        this._powerBtn.connect('clicked', () => {
            if (this._contextMenuActor && this._contextMenuActor._isPowerMenu) {
                this._closeContextMenu();
            } else {
                this._showPowerMenu();
            }
        });
        powerBox.add_actor(this._powerBtn);
        footer.add_actor(powerBox);

        this._mainBox.add_actor(footer);
    }

    _getPreferredTerminalInfo() {
        let execCmd = "";
        try {
            if (this._terminalSettings) {
                execCmd = (this._terminalSettings.get_string("exec") || "").trim();
            }
        } catch (e) {
            execCmd = "";
        }

        if (!execCmd) {
            try {
                let schemaSource = Gio.SettingsSchemaSource.get_default();
                if (schemaSource && schemaSource.lookup("org.gnome.desktop.default-applications.terminal", true)) {
                    let gnomeTerm = new Gio.Settings({
                        schema_id: "org.gnome.desktop.default-applications.terminal"
                    });
                    execCmd = (gnomeTerm.get_string("exec") || "").trim();
                }
            } catch (e) {
                // Ignore fallback failure
            }
        }

        if (!execCmd) {
            execCmd = "x-terminal-emulator";
        }

        let tokens = execCmd.split(/\s+/).filter(Boolean);
        let hasArgs = tokens.length > 1;
        let execBase = tokens.length > 0 ? GLib.path_get_basename(tokens[0]).toLowerCase() : "";

        let matchedApp = null;
        let displayName = "";
        if (execBase && this.appSys) {
            try {
                for (let info of Gio.AppInfo.get_all()) {
                    let infoExec = info.get_executable ? (info.get_executable() || "") : "";
                    let infoBase = infoExec ? GLib.path_get_basename(infoExec).toLowerCase() : "";
                    let id = info.get_id ? (info.get_id() || "") : "";
                    if (infoBase === execBase || id.toLowerCase() === `${execBase}.desktop`) {
                        let app = id ? this.appSys.lookup_app(id) : null;
                        if (app) {
                            matchedApp = app;
                            displayName = app.get_name() || "";
                            break;
                        }
                    }
                }
            } catch (e) {
                // Fall back to execCmd launch
            }
        }

        let tooltip = "Terminal";
        if (displayName) {
            tooltip = /terminal/i.test(displayName) ? displayName : `Terminal (${displayName})`;
        } else if (execBase && execBase !== "x-terminal-emulator") {
            tooltip = `Terminal (${execBase})`;
        }

        return {
            execCmd,
            tooltip,
            app: hasArgs ? null : matchedApp
        };
    }

    _createPreferredTerminalButton() {
        let info = this._getPreferredTerminalInfo();
        let btn = new St.Button({
            style_class: 'eleven-footer-button',
            reactive: true,
            can_focus: true
        });
        btn.set_child(new St.Icon({
            icon_name: 'utilities-terminal-symbolic',
            icon_type: St.IconType.SYMBOLIC,
            icon_size: 16
        }));
        new Tooltips.Tooltip(btn, info.tooltip);
        btn.connect('clicked', () => {
            this.menu.close();
            let current = this._getPreferredTerminalInfo();
            if (current.app) {
                current.app.open_new_window(-1);
            } else {
                Main.Util.spawnCommandLine(current.execCmd);
            }
        });
        return btn;
    }

    _rebuildFooterButtons() {
        if (!this._placesBox) return;
        this._placesBox.destroy_all_children();

        let entries = Array.isArray(this.footerQuickItems) ? this.footerQuickItems : [];
        entries.forEach(entry => {
            if (!entry || !entry.command) return;
            let iconName = (entry.icon || "application-x-executable-symbolic").trim();
            let tooltip = entry.label || entry.command;
            this._placesBox.add_actor(this._createFooterButton(iconName, tooltip, entry.command));
        });

        if (this.showPreferredTerminal !== false) {
            this._placesBox.add_actor(this._createPreferredTerminalButton());
        }
    }

    _createFooterButton(iconName, tooltipText, command) {
        let btn = new St.Button({
            style_class: 'eleven-footer-button',
            reactive: true,
            can_focus: true
        });

        let icon;
        if (iconName.startsWith("/")) {
            let gicon = new Gio.FileIcon({ file: Gio.File.new_for_path(iconName) });
            icon = new St.Icon({ gicon: gicon, icon_size: 16 });
        } else {
            let iconType = iconName.endsWith("-symbolic")
                ? St.IconType.SYMBOLIC
                : St.IconType.FULLCOLOR;
            icon = new St.Icon({
                icon_name: iconName,
                icon_type: iconType,
                icon_size: 16
            });
        }

        btn.set_child(icon);
        new Tooltips.Tooltip(btn, tooltipText);
        btn.connect('clicked', () => {
            this.menu.close();
            Main.Util.spawnCommandLine(command);
        });
        return btn;
    }

    _onMenuKeyPress(event) {
        let symbol = event.get_key_symbol();

        if (symbol === Clutter.KEY_Escape) {
            if (this._contextMenuActor) {
                this._closeContextMenu();
                return Clutter.EVENT_STOP;
            }
            if (this._viewMode === "all") {
                this._viewMode = "home";
                this._renderHomeView();
                global.stage.set_key_focus(this._searchEntry);
                return Clutter.EVENT_STOP;
            }
            this.menu.close();
            return Clutter.EVENT_STOP;
        }

        let focused = global.stage.get_key_focus();
        let idx = this._navItems.indexOf(focused);
        if (idx === -1) return Clutter.EVENT_PROPAGATE;

        let nextIdx = idx;
        if (symbol === Clutter.KEY_Right) {
            nextIdx = Math.min(idx + 1, this._navItems.length - 1);
        } else if (symbol === Clutter.KEY_Left) {
            nextIdx = Math.max(idx - 1, 0);
        } else if (symbol === Clutter.KEY_Down) {
            let step = (this._viewMode === "home" && idx < this._pinnedCount) ? 6 : this._navCols;
            nextIdx = Math.min(idx + step, this._navItems.length - 1);
        } else if (symbol === Clutter.KEY_Up) {
            let step = (this._viewMode === "home" && idx < this._pinnedCount) ? 6 : this._navCols;
            if (idx - step < 0) {
                global.stage.set_key_focus(this._searchEntry);
                return Clutter.EVENT_STOP;
            }
            nextIdx = idx - step;
        } else {
            return Clutter.EVENT_PROPAGATE;
        }

        if (nextIdx !== idx) {
            let target = this._navItems[nextIdx];
            global.stage.set_key_focus(target);
            this._ensureActorVisible(target);
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _ensureActorVisible(actor) {
        let adjustment = this._scrollView.get_vscroll_bar().get_adjustment();
        let [value, lower, upper, stepIncrement, pageIncrement, pageSize] = adjustment.get_values();
        let box = actor.get_allocation_box();
        if (box.y1 < value) {
            adjustment.set_value(box.y1);
        } else if (box.y2 > value + pageSize) {
            adjustment.set_value(box.y2 - pageSize);
        }
    }

    _loadApplications() {
        let appsMap = new Map();
        let tree = new CMenu.Tree({ menu_basename: 'cinnamon-applications.menu' });
        tree.load_sync();

        let extractApps = (dir) => {
            let iter = dir.iter();
            let nextType;
            while ((nextType = iter.next()) !== CMenu.TreeItemType.INVALID) {
                if (nextType === CMenu.TreeItemType.DIRECTORY) {
                    let subDir = iter.get_directory();
                    if (!subDir.get_is_nodisplay()) {
                        extractApps(subDir);
                    }
                } else if (nextType === CMenu.TreeItemType.ENTRY) {
                    let entry = iter.get_entry();
                    if (!entry.get_app_info().get_nodisplay()) {
                        let app = this.appSys.lookup_app(entry.get_desktop_file_id());
                        if (app && !appsMap.has(app.get_id())) {
                            appsMap.set(app.get_id(), app);
                        }
                    }
                }
            }
        };

        extractApps(tree.get_root_directory());

        this._allApps = Array.from(appsMap.values()).sort((a, b) => a.get_name().localeCompare(b.get_name()));
    }

    _loadModernSettingsIndex() {
        if (!GLib.file_test(MODERN_SETTINGS_MAIN_PATH, GLib.FileTest.IS_REGULAR)) {
            this._modernSettings = [];
            this._modernSettingsMtime = 0;
            return;
        }

        try {
            let file = Gio.File.new_for_path(MODERN_SETTINGS_MAIN_PATH);
            let info = file.query_info("time::modified", Gio.FileQueryInfoFlags.NONE, null);
            let mtime = info.get_attribute_uint64("time::modified");
            if (mtime && mtime === this._modernSettingsMtime && this._modernSettings.length > 0) {
                return;
            }

            let [ok, bytes] = GLib.file_get_contents(MODERN_SETTINGS_MAIN_PATH);
            if (!ok || !bytes) {
                this._modernSettings = [];
                return;
            }

            let src = ByteArray.toString(bytes);
            let unescape = (s) => s.replace(/\\"/g, '"').replace(/\\\\/g, '\\');

            let moduleRoutes = new Map();
            let exactRouteToMod = new Map();
            let pageRouteToMod = new Map();

            let routesMatch = src.match(/MODULE_ROUTES[^=]*=\s*\{([\s\S]*?)\n\}/);
            if (routesMatch) {
                let routeRegex = /["']([^"']+)["']\s*:\s*\(\s*["']([^"']+)["']\s*,\s*(?:["']([^"']+)["']|None)\s*\)/g;
                let m;
                while ((m = routeRegex.exec(routesMatch[1])) !== null) {
                    let mod = m[1];
                    let pageId = m[2];
                    let subPageId = m[3] || null;
                    moduleRoutes.set(mod, { pageId, subPageId });

                    let exactKey = `${pageId}:${subPageId || ""}`;
                    if (!exactRouteToMod.has(exactKey)) {
                        exactRouteToMod.set(exactKey, mod);
                    }
                    if (!pageRouteToMod.has(pageId) || subPageId === null || subPageId === "main") {
                        if (!pageRouteToMod.has(pageId) || mod === pageId) {
                            pageRouteToMod.set(pageId, mod);
                        }
                    }
                }
            }

            let entries = [];
            let indexMatch = src.match(/SETTINGS_SEARCH_INDEX[^=]*=\s*\[([\s\S]*?)\n\]/);
            if (indexMatch) {
                let entryRegex = /\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*"((?:[^"\\]|\\.)*)"\s*,\s*(?:"((?:[^"\\]|\\.)*)"|None)\s*,\s*"((?:[^"\\]|\\.)*)"\s*\)/g;
                let m;
                while ((m = entryRegex.exec(indexMatch[1])) !== null) {
                    let title = unescape(m[1]);
                    let breadcrumb = unescape(m[2]);
                    let icon = unescape(m[3]);
                    let pageId = unescape(m[4]);
                    let subPageId = m[5] ? unescape(m[5]) : null;
                    let keywords = unescape(m[6]);

                    let exactKey = `${pageId}:${subPageId || ""}`;
                    let cliArg = exactRouteToMod.get(exactKey) || null;
                    if (!cliArg && subPageId) {
                        if (moduleRoutes.has(subPageId)) {
                            cliArg = subPageId;
                        } else {
                            let prefix = subPageId.split("-")[0];
                            if (moduleRoutes.has(prefix)) {
                                cliArg = prefix;
                            }
                        }
                    }
                    if (!cliArg) {
                        cliArg = pageRouteToMod.get(pageId) || (moduleRoutes.has(pageId) ? pageId : null);
                    }

                    entries.push({
                        title,
                        breadcrumb,
                        icon,
                        pageId,
                        subPageId,
                        keywords,
                        cliArg,
                        titleLower: title.toLowerCase(),
                        haystack: `${title} ${breadcrumb} ${keywords}`.toLowerCase()
                    });
                }
            }

            this._modernSettings = entries;
            this._modernSettingsMtime = mtime;
        } catch (e) {
            global.logError(`Eleven Menu: failed to load cinnamon-settings-modern index: ${e}`);
            this._modernSettings = [];
        }
    }

    _searchModernSettings(query) {
        if (!this._modernSettings || this._modernSettings.length === 0) return [];
        let q = query.toLowerCase();
        let tokens = q.split(/\s+/).filter(Boolean);
        if (tokens.length === 0) return [];

        let scored = [];
        for (let item of this._modernSettings) {
            if (tokens.every(tok => item.haystack.includes(tok))) {
                let score = item.titleLower.includes(q) ? 0 : 1;
                scored.push({ score, item });
            }
        }
        scored.sort((a, b) => {
            if (a.score !== b.score) return a.score - b.score;
            return a.item.titleLower.localeCompare(b.item.titleLower);
        });
        return scored.map(s => s.item);
    }

    _refreshCurrentView() {
        this._closeContextMenu();
        if (this._viewMode === "home") {
            this._renderHomeView();
        } else if (this._viewMode === "all") {
            this._renderAllAppsView();
        } else if (this._viewMode === "search") {
            this._renderSearchView(this._searchEntry.get_text().trim());
        }
    }

    _renderHomeView() {
        this._stopTouchInertia();
        this._calcResult = null;
        this._calcHintLabel = null;
        this._stickyHeaderBox.destroy_all_children();
        this._contentBox.destroy_all_children();
        this._navItems = [];
        this._navCols = 2;

        let pinnedHeader = new St.BoxLayout({ style_class: 'eleven-section-header' });
        let pinnedTitle = new St.Label({
            text: "Pinned",
            style_class: 'eleven-section-title',
            y_align: Clutter.ActorAlign.CENTER
        });
        pinnedTitle.set_x_expand(true);

        let allAppsBtn = new St.Button({
            label: "All apps  >",
            style_class: 'eleven-pill-button',
            reactive: true,
            can_focus: true
        });
        allAppsBtn.connect('clicked', () => {
            this._viewMode = "all";
            this._renderAllAppsView();
        });

        pinnedHeader.add_actor(pinnedTitle);
        pinnedHeader.add_actor(allAppsBtn);
        this._stickyHeaderBox.add_actor(pinnedHeader);
        this._stickyHeaderBox.show();

        let favApps = this.favorites.getFavorites().slice(0, 18);
        this._pinnedCount = favApps.length;

        let gridLayout = new Clutter.GridLayout({ column_homogeneous: true });
        let gridActor = new Clutter.Actor({ layout_manager: gridLayout });
        let cols = 6;

        favApps.forEach((app, idx) => {
            let row = Math.floor(idx / cols);
            let col = idx % cols;
            let tile = this._createGridTile(app);
            this._navItems.push(tile);
            gridLayout.attach(tile, col, row, 1, 1);
        });
        this._contentBox.add_actor(gridActor);

        let recHeader = new St.BoxLayout({ style_class: 'eleven-section-header' });
        recHeader.set_style("margin-top: 12px;");
        recHeader.add_actor(new St.Label({
            text: "Recommended",
            style_class: 'eleven-section-title'
        }));
        this._contentBox.add_actor(recHeader);

        let recLayout = new Clutter.GridLayout({ column_homogeneous: true });
        let recActor = new Clutter.Actor({ layout_manager: recLayout });

        let recentItems = this._getRecentItems(6);
        let recWidgets = [];

        recentItems.forEach(item => {
            recWidgets.push(this._createRecentFileItem(item));
        });

        if (recWidgets.length < 6) {
            let favIds = new Set(favApps.map(a => a.get_id()));
            let extraApps = this._allApps.filter(a => !favIds.has(a.get_id())).slice(0, 6 - recWidgets.length);
            extraApps.forEach(app => {
                recWidgets.push(this._createRecommendedAppItem(app));
            });
        }

        recWidgets.forEach((widget, idx) => {
            let row = Math.floor(idx / 2);
            let col = idx % 2;
            this._navItems.push(widget);
            recLayout.attach(widget, col, row, 1, 1);
        });
        this._contentBox.add_actor(recActor);
    }

    _getRecentItems(limit) {
        let items = this.recentManager.get_items()
            .filter(item => item.exists() && item.get_uri().startsWith("file://"))
            .sort((a, b) => b.get_modified() - a.get_modified());
        return items.slice(0, limit);
    }

    _renderAllAppsView() {
        this._stopTouchInertia();
        this._calcResult = null;
        this._calcHintLabel = null;
        this._contentBox.destroy_all_children();
        this._stickyHeaderBox.destroy_all_children();
        this._navItems = [];
        this._navCols = 1;

        let header = new St.BoxLayout({ style_class: 'eleven-section-header' });
        let title = new St.Label({
            text: "All apps",
            style_class: 'eleven-section-title',
            y_align: Clutter.ActorAlign.CENTER
        });
        title.set_x_expand(true);

        let backBtn = new St.Button({
            label: "<  Back",
            style_class: 'eleven-pill-button',
            reactive: true,
            can_focus: true
        });
        backBtn.connect('clicked', () => {
            this._viewMode = "home";
            this._renderHomeView();
        });

        header.add_actor(title);
        header.add_actor(backBtn);
        this._stickyHeaderBox.add_actor(header);
        this._stickyHeaderBox.show();

        this._allApps.forEach(app => {
            let item = this._createListItem(app);
            this._navItems.push(item);
            this._contentBox.add_actor(item);
        });
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 20, () => {
            this._updateAllAppsEdgeFade();
            return GLib.SOURCE_REMOVE;
        });
    }

    _evaluateMathExpression(rawQuery) {
        if (!rawQuery || typeof rawQuery !== "string") return null;
        let trimmed = rawQuery.trim();
        if (!trimmed) return null;

        let forceEval = false;
        if (trimmed.startsWith("=")) {
            forceEval = true;
            trimmed = trimmed.slice(1).trim();
        }
        if (trimmed.endsWith("=")) {
            forceEval = true;
            trimmed = trimmed.slice(0, -1).trim();
        }
        if (!trimmed) return null;

        // Normalize common Unicode math symbols and "X% of Y" shorthand
        let expr = trimmed
            .replace(/[×·]/g, "*")
            .replace(/[÷]/g, "/")
            .replace(/[−–—]/g, "-")
            .replace(/π/g, "pi")
            .replace(/\b(\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)\s*%\s*of\s+/gi, "($1%)*")
            .replace(/\bmod\b/gi, " mod ")
            .replace(/(\d|\))\s*[xX]\s*(?=\d|\(|\.)/g, "$1*");

        // Remove thousands separators inside numbers (e.g. 1,250.5 -> 1250.5)
        expr = expr.replace(/(\d),(?=\d{3}(?:\b|\.|,))/g, "$1");

        // Tokenize safely (reject any unrecognized character immediately)
        const tokens = [];
        let i = 0;
        let hasOperation = false;
        while (i < expr.length) {
            let ch = expr[i];
            if (/\s/.test(ch)) {
                i++;
                continue;
            }
            if ((ch >= "0" && ch <= "9") || (ch === "." && i + 1 < expr.length && expr[i + 1] >= "0" && expr[i + 1] <= "9")) {
                let start = i;
                while (i < expr.length && expr[i] >= "0" && expr[i] <= "9") i++;
                if (i < expr.length && expr[i] === ".") {
                    i++;
                    while (i < expr.length && expr[i] >= "0" && expr[i] <= "9") i++;
                }
                // Scientific notation (e.g. 1e6, 2.5e-3)
                if (i < expr.length && (expr[i] === "e" || expr[i] === "E")) {
                    let expPos = i + 1;
                    if (expPos < expr.length && (expr[expPos] === "+" || expr[expPos] === "-")) expPos++;
                    if (expPos < expr.length && expr[expPos] >= "0" && expr[expPos] <= "9") {
                        i = expPos;
                        while (i < expr.length && expr[i] >= "0" && expr[i] <= "9") i++;
                        hasOperation = true;
                    }
                }
                let num = Number(expr.slice(start, i));
                if (!Number.isFinite(num)) return null;
                tokens.push({ type: "num", value: num });
                continue;
            }
            if ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z")) {
                let start = i;
                while (i < expr.length && /[a-zA-Z0-9]/.test(expr[i])) i++;
                let word = expr.slice(start, i).toLowerCase();
                if (word === "mod") {
                    hasOperation = true;
                    tokens.push({ type: "op", value: "mod" });
                } else {
                    tokens.push({ type: "ident", value: word });
                }
                continue;
            }
            if (ch === "*" && expr[i + 1] === "*") {
                hasOperation = true;
                tokens.push({ type: "op", value: "^" });
                i += 2;
                continue;
            }
            if ("+-*/^%!(),".includes(ch)) {
                if ("+-*/^%!()".includes(ch)) hasOperation = true;
                let tokType = (ch === "(" || ch === ")" || ch === ",") ? ch : "op";
                tokens.push({ type: tokType, value: ch });
                i++;
                continue;
            }
            return null;
        }

        if (tokens.length === 0) return null;

        const CONSTANTS = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 };
        const FUNCTIONS = {
            sqrt: (a) => Math.sqrt(a),
            cbrt: (a) => Math.cbrt(a),
            abs: (a) => Math.abs(a),
            round: (a) => Math.round(a),
            floor: (a) => Math.floor(a),
            ceil: (a) => Math.ceil(a),
            sin: (a) => Math.sin(a),
            cos: (a) => Math.cos(a),
            tan: (a) => Math.tan(a),
            asin: (a) => Math.asin(a),
            acos: (a) => Math.acos(a),
            atan: (a) => Math.atan(a),
            log: (a) => Math.log10(a),
            log10: (a) => Math.log10(a),
            log2: (a) => Math.log2(a),
            ln: (a) => Math.log(a),
            exp: (a) => Math.exp(a),
            pow: (a, b) => Math.pow(a, b),
            min: (...args) => Math.min(...args),
            max: (...args) => Math.max(...args)
        };

        // Avoid triggering calculator on plain single numbers or single letters like "e" or "7"
        if (!forceEval && !hasOperation) {
            if (tokens.length === 1 && tokens[0].type === "ident" && (tokens[0].value === "pi" || tokens[0].value === "tau")) {
                // Allow explicit constants pi / tau
            } else {
                return null;
            }
        }

        // Insert implicit multiplication: 2(3+4), (2)(3), 2pi, 50%(20)
        const expanded = [];
        for (let k = 0; k < tokens.length; k++) {
            let cur = tokens[k];
            if (k > 0) {
                let prev = tokens[k - 1];
                let prevIsVal = prev.type === "num" || prev.type === ")" ||
                    (prev.type === "ident" && Object.prototype.hasOwnProperty.call(CONSTANTS, prev.value)) ||
                    (prev.type === "op" && (prev.value === "!" || prev.value === "%"));
                let curStartsVal = cur.type === "(" || cur.type === "ident" || cur.type === "num";
                if (prevIsVal && curStartsVal) {
                    // Don't insert '*' after '%' if '%' is acting as binary modulo before a value
                    let prevIsMod = prev.type === "op" && prev.value === "%";
                    if (!prevIsMod) {
                        hasOperation = true;
                        expanded.push({ type: "op", value: "*" });
                    }
                }
            }
            expanded.push(cur);
        }

        let pos = 0;
        const peek = () => expanded[pos] || null;
        const consume = () => expanded[pos++];

        const factorial = (n) => {
            if (!Number.isInteger(n) || n < 0 || n > 170) return NaN;
            let res = 1;
            for (let k = 2; k <= n; k++) res *= k;
            return res;
        };

        // Returns { val, isPercent } so "200 + 15%" computes 200 + (200 * 0.15) = 230
        const parseAddSub = () => {
            let left = parseMulDiv();
            if (left === null) return null;
            let val = left.val;

            while (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
                let op = consume().value;
                let right = parseMulDiv();
                if (right === null) return null;
                let rhs = right.isPercent ? (val * right.val) : right.val;
                val = (op === "+") ? (val + rhs) : (val - rhs);
            }
            return { val, isPercent: false };
        };

        const parseMulDiv = () => {
            let left = parseUnary();
            if (left === null) return null;
            let val = left.val;
            let isPercent = left.isPercent;

            while (peek() && peek().type === "op" &&
                (peek().value === "*" || peek().value === "/" || peek().value === "mod" || peek().value === "%")) {
                let op = consume().value;
                let right = parseUnary();
                if (right === null) return null;
                isPercent = false;
                if (op === "*") val = val * right.val;
                else if (op === "/") val = val / right.val;
                else val = val % right.val;
            }
            return { val, isPercent };
        };

        const parseUnary = () => {
            if (peek() && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
                let op = consume().value;
                let operand = parseUnary();
                if (operand === null) return null;
                return { val: op === "-" ? -operand.val : operand.val, isPercent: operand.isPercent };
            }
            return parsePower();
        };

        const parsePower = () => {
            let base = parsePostfix();
            if (base === null) return null;
            if (peek() && peek().type === "op" && peek().value === "^") {
                consume();
                let exp = parseUnary();
                if (exp === null) return null;
                return { val: Math.pow(base.val, exp.val), isPercent: false };
            }
            return base;
        };

        const parsePostfix = () => {
            let node = parsePrimary();
            if (node === null) return null;
            while (peek() && peek().type === "op" && (peek().value === "!" || peek().value === "%")) {
                if (peek().value === "!") {
                    consume();
                    node = { val: factorial(node.val), isPercent: false };
                } else {
                    // Treat '%' as binary modulo if immediately followed by a value/unary; otherwise postfix percent
                    let next = expanded[pos + 1] || null;
                    let startsValue = next && (
                        next.type === "num" ||
                        next.type === "(" ||
                        next.type === "ident" ||
                        (next.type === "op" && (next.value === "+" || next.value === "-"))
                    );
                    if (startsValue) break;
                    consume();
                    node = { val: node.val / 100.0, isPercent: true };
                }
            }
            return node;
        };

        const parsePrimary = () => {
            let tok = peek();
            if (!tok) return null;

            if (tok.type === "num") {
                consume();
                return { val: tok.value, isPercent: false };
            }

            if (tok.type === "ident") {
                consume();
                if (Object.prototype.hasOwnProperty.call(CONSTANTS, tok.value)) {
                    return { val: CONSTANTS[tok.value], isPercent: false };
                }
                if (Object.prototype.hasOwnProperty.call(FUNCTIONS, tok.value)) {
                    if (!peek() || peek().type !== "(") return null;
                    consume(); // '('
                    let args = [];
                    if (peek() && peek().type !== ")") {
                        while (true) {
                            let arg = parseAddSub();
                            if (arg === null) return null;
                            args.push(arg.val);
                            if (peek() && peek().type === ",") {
                                consume();
                                continue;
                            }
                            break;
                        }
                    }
                    if (!peek() || peek().type !== ")" || args.length === 0) return null;
                    consume(); // ')'
                    if (tok.value === "pow" && args.length !== 2) return null;
                    if (tok.value !== "pow" && tok.value !== "min" && tok.value !== "max" && args.length !== 1) return null;
                    return { val: FUNCTIONS[tok.value](...args), isPercent: false };
                }
                return null;
            }

            if (tok.type === "(") {
                consume();
                let inner = parseAddSub();
                if (inner === null || !peek() || peek().type !== ")") return null;
                consume();
                return { val: inner.val, isPercent: false };
            }

            return null;
        };

        let parsed = parseAddSub();
        if (parsed === null || pos !== expanded.length) return null;
        let result = parsed.val;
        if (typeof result !== "number" || !Number.isFinite(result)) return null;

        // Clean floating point artifacts like 0.1 + 0.2 = 0.30000000000000004
        let clean = Math.abs(result) < 1e-12 ? 0 : Number(result.toPrecision(12));
        let rawStr = String(clean);
        let displayStr = rawStr;
        if (Math.abs(clean) >= 1000 && Math.abs(clean) < 1e15 && !rawStr.includes("e")) {
            let parts = rawStr.split(".");
            parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
            displayStr = parts.join(".");
        }

        return {
            expression: trimmed,
            raw: rawStr,
            display: displayStr
        };
    }

    _copyCalcResult() {
        if (!this._calcResult) return;
        let clipboard = St.Clipboard.get_default();
        clipboard.set_text(St.ClipboardType.CLIPBOARD, this._calcResult.raw);
        clipboard.set_text(St.ClipboardType.PRIMARY, this._calcResult.raw);

        if (this._calcCopyTimeoutId) {
            GLib.source_remove(this._calcCopyTimeoutId);
            this._calcCopyTimeoutId = 0;
        }
        if (this._calcHintLabel && !this._calcHintLabel.is_finalized()) {
            this._calcHintLabel.set_text("Copied!");
            this._calcCopyTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1400, () => {
                this._calcCopyTimeoutId = 0;
                if (this._calcHintLabel && !this._calcHintLabel.is_finalized()) {
                    this._calcHintLabel.set_text("Click or Enter to copy");
                }
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _createCalcResultCard(calc) {
        let btn = new St.Button({
            style_class: 'eleven-calc-card',
            reactive: true,
            can_focus: true,
            x_align: St.Align.START,
            x_fill: true
        });
        btn.set_x_expand(true);

        let row = new St.BoxLayout({ style: 'spacing: 12px;' });
        row.set_x_expand(true);

        let icon = new St.Icon({
            icon_name: 'accessories-calculator-symbolic',
            icon_type: St.IconType.SYMBOLIC,
            icon_size: 26,
            y_align: Clutter.ActorAlign.CENTER
        });
        row.add_actor(icon);

        let textBox = new St.BoxLayout({ vertical: true, style: 'spacing: 2px;' });
        textBox.set_x_expand(true);

        let exprLabel = new St.Label({
            text: `${calc.expression} =`,
            style_class: 'eleven-calc-expr'
        });
        let valLabel = new St.Label({
            text: calc.display,
            style_class: 'eleven-calc-value'
        });
        textBox.add_actor(exprLabel);
        textBox.add_actor(valLabel);
        row.add_actor(textBox);

        let hintLabel = new St.Label({
            text: "Click or Enter to copy",
            style_class: 'eleven-calc-hint',
            y_align: Clutter.ActorAlign.CENTER
        });
        this._calcHintLabel = hintLabel;
        row.add_actor(hintLabel);

        btn.set_child(row);

        btn.connect('clicked', () => {
            if (this._shouldSuppressClick()) return;
            this._copyCalcResult();
        });
        btn.connect('key-press-event', (actor, event) => {
            let sym = event.get_key_symbol();
            if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter || sym === Clutter.KEY_space) {
                this._copyCalcResult();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return btn;
    }

    _renderSearchView(query) {
        this._stopTouchInertia();
        this._stickyHeaderBox.destroy_all_children();
        this._contentBox.destroy_all_children();
        this._calcHintLabel = null;

        let calc = this._evaluateMathExpression(query);
        this._calcResult = calc;

        let searchHeader = new St.BoxLayout({ style_class: 'eleven-section-header' });
        let searchTitle = new St.Label({
            text: calc ? "Calculator" : "Search results",
            style_class: 'eleven-section-title',
            y_align: Clutter.ActorAlign.CENTER
        });
        searchTitle.set_x_expand(true);

        let clearSearchBtn = new St.Button({
            label: "<  Back",
            style_class: 'eleven-pill-button',
            reactive: true,
            can_focus: true
        });
        clearSearchBtn.connect('clicked', () => {
            this._searchEntry.set_text("");
            global.stage.set_key_focus(this._searchEntry);
        });

        searchHeader.add_actor(searchTitle);
        searchHeader.add_actor(clearSearchBtn);
        this._stickyHeaderBox.add_actor(searchHeader);
        this._stickyHeaderBox.show();
        this._navItems = [];
        this._navCols = 1;

        if (calc) {
            let calcCard = this._createCalcResultCard(calc);
            this._navItems.push(calcCard);
            this._contentBox.add_actor(calcCard);
        }

        let q = query.toLowerCase();

        let appMatches = this._allApps.filter(app => {
            let appId = (app.get_id() || "").toLowerCase();
            let name = (app.get_name() || "").toLowerCase();
            let desc = (app.get_description() || "").toLowerCase();
            return name.includes(q) || desc.includes(q) || appId.includes(q);
        });

        let settingMatches = this._searchModernSettings(query);

        if (appMatches.length > 0) {
            this._topSearchResult = { type: "app", app: appMatches[0] };
        } else if (settingMatches.length > 0) {
            this._topSearchResult = { type: "setting", setting: settingMatches[0] };
        } else {
            this._topSearchResult = null;
        }

        if (appMatches.length === 0 && settingMatches.length === 0) {
            if (!calc) {
                let emptyText = this._modernSettings.length > 0
                    ? `No applications or settings found for "${query}"`
                    : `No applications found for "${query}"`;
                let emptyLabel = new St.Label({ text: emptyText });
                emptyLabel.set_style("padding: 16px;");
                this._contentBox.add_actor(emptyLabel);
            }
            return;
        }

        if (appMatches.length > 0) {
            if (settingMatches.length > 0) {
                let appsGroupLabel = new St.Label({
                    text: "Applications",
                    style_class: 'eleven-search-group-label'
                });
                this._contentBox.add_actor(appsGroupLabel);
            }
            appMatches.forEach(app => {
                let item = this._createListItem(app);
                this._navItems.push(item);
                this._contentBox.add_actor(item);
            });
        }

        if (settingMatches.length > 0) {
            let settingsGroupLabel = new St.Label({
                text: "Settings",
                style_class: 'eleven-search-group-label'
            });
            if (appMatches.length > 0) {
                settingsGroupLabel.set_style("margin-top: 8px;");
            }
            this._contentBox.add_actor(settingsGroupLabel);

            let maxSettings = appMatches.length > 0 ? 8 : 12;
            settingMatches.slice(0, maxSettings).forEach(setting => {
                let item = this._createSettingListItem(setting);
                this._navItems.push(item);
                this._contentBox.add_actor(item);
            });
        }
    }

    _getScrollAdjustment() {
        if (!this._scrollView || !this._scrollView.get_vscroll_bar) return null;
        let vbar = this._scrollView.get_vscroll_bar();
        return vbar ? vbar.get_adjustment() : null;
    }

    _canScrollVertically() {
        let vAdj = this._getScrollAdjustment();
        if (!vAdj) return false;
        let [, lower, upper, , , pageSize] = vAdj.get_values();
        return (upper - lower) > (pageSize + 1);
    }

    _isPointInActor(actor, x, y) {
        if (!actor || actor.is_finalized() || !actor.visible) return false;
        let [ax, ay] = actor.get_transformed_position();
        let [aw, ah] = actor.get_transformed_size();
        return aw > 0 && ah > 0 && x >= ax && x <= (ax + aw) && y >= ay && y <= (ay + ah);
    }

    _isInScrollContent(actor, x, y) {
        if (!this._scrollView || this._scrollView.is_finalized()) return false;
        if (this._contextMenuActor && (
            (actor && !actor.is_finalized() && this._contextMenuActor.contains(actor)) ||
            this._isPointInActor(this._contextMenuActor, x, y)
        )) {
            return false;
        }
        let vbar = this._scrollView.get_vscroll_bar ? this._scrollView.get_vscroll_bar() : null;
        if (vbar && (
            (actor && !actor.is_finalized() && vbar.contains(actor)) ||
            this._isPointInActor(vbar, x, y)
        )) {
            return false;
        }
        if (actor && !actor.is_finalized() && this._scrollView.contains(actor)) {
            return true;
        }
        return this._isPointInActor(this._scrollView, x, y);
    }

    _stopTouchInertia() {
        if (this._touchScroll && this._touchScroll.inertiaId) {
            GLib.source_remove(this._touchScroll.inertiaId);
            this._touchScroll.inertiaId = 0;
        }
    }

    _resetTouchScroll() {
        if (!this._touchScroll) return;
        this._touchScroll.active = false;
        this._touchScroll.dragging = false;
        this._touchScroll.velocity = 0;
    }

    _shouldSuppressClick() {
        if (!this._touchScroll) return false;
        return this._touchScroll.dragging || GLib.get_monotonic_time() < this._touchScroll.suppressClickUntil;
    }

    _startTouchInertia(initialVelocity) {
        this._stopTouchInertia();
        if (Math.abs(initialVelocity) < 0.12) return;

        let velocity = Math.max(-4.5, Math.min(4.5, initialVelocity));
        const frameMs = 16;
        const friction = 0.91;

        this._touchScroll.inertiaId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, frameMs, () => {
            if (this._willUnmount || !this.menu || !this.menu.isOpen) {
                this._touchScroll.inertiaId = 0;
                return GLib.SOURCE_REMOVE;
            }
            let vAdj = this._getScrollAdjustment();
            if (!vAdj) {
                this._touchScroll.inertiaId = 0;
                return GLib.SOURCE_REMOVE;
            }

            let [value, lower, upper, , , pageSize] = vAdj.get_values();
            let maxVal = Math.max(lower, upper - pageSize);
            let nextVal = Math.max(lower, Math.min(maxVal, value - velocity * frameMs));
            if (Math.abs(nextVal - value) < 0.05) {
                this._touchScroll.inertiaId = 0;
                return GLib.SOURCE_REMOVE;
            }

            vAdj.set_value(nextVal);
            velocity *= friction;

            if (Math.abs(velocity) < 0.03) {
                this._touchScroll.inertiaId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    // Invoked by Cinnamon's PopupMenuManager on stage captured-event while the menu is open.
    // On X11 Cinnamon, single-finger touch drags are delivered as pointer BUTTON_PRESS/MOTION/BUTTON_RELEASE
    // (the same event stream StScrollBar uses), so tracking button 1 directly avoids X11 passive touch grab
    // cancellation and device-type filtering issues while preserving normal taps/clicks (< 8px movement).
    menuEventFilter(event) {
        if (!this.menu || !this.menu.isOpen || !this._touchScroll) return false;

        let ts = this._touchScroll;
        let type = event.type();

        if (type === Clutter.EventType.BUTTON_PRESS && event.get_button() === 1) {
            let src = event.get_source();
            let [x, y] = event.get_coords();
            if (this._isInScrollContent(src, x, y)) {
                let wasCoasting = Boolean(ts.inertiaId);
                this._stopTouchInertia();

                if (this._canScrollVertically()) {
                    ts.active = true;
                    ts.dragging = false;
                    ts.startX = x;
                    ts.startY = y;
                    ts.lastY = y;
                    ts.lastTime = GLib.get_monotonic_time();
                    ts.velocity = 0;

                    // Tapping to stop fast momentum coasting shouldn't accidentally launch the tapped app
                    if (wasCoasting) {
                        ts.suppressClickUntil = GLib.get_monotonic_time() + 300000;
                    }
                }
            }
            return false;
        }

        if (type === Clutter.EventType.MOTION) {
            if (!ts.active) return false;

            let [x, y] = event.get_coords();
            let dy = y - ts.lastY;
            let totalDy = y - ts.startY;
            let totalDx = x - ts.startX;

            if (!ts.dragging) {
                if (Math.abs(totalDy) >= 8 && Math.abs(totalDy) >= Math.abs(totalDx) * 0.75) {
                    ts.dragging = true;
                    this._closeContextMenu();
                } else {
                    return false;
                }
            }

            let vAdj = this._getScrollAdjustment();
            if (vAdj) {
                let [value, lower, upper, , , pageSize] = vAdj.get_values();
                let maxVal = Math.max(lower, upper - pageSize);
                let nextVal = Math.max(lower, Math.min(maxVal, value - dy));
                vAdj.set_value(nextVal);
            }

            let now = GLib.get_monotonic_time();
            let dtMs = (now - ts.lastTime) / 1000.0;
            if (dtMs > 0.5 && dtMs < 120) {
                let instVel = dy / dtMs;
                ts.velocity = ts.velocity * 0.65 + instVel * 0.35;
            } else if (dtMs >= 120) {
                ts.velocity = 0;
            }
            ts.lastY = y;
            ts.lastTime = now;
            ts.suppressClickUntil = now + 450000;
            return true;
        }

        if (type === Clutter.EventType.BUTTON_RELEASE && event.get_button() === 1) {
            if (!ts.active) return false;

            let wasDragging = ts.dragging;
            let vel = ts.velocity;
            let elapsedMs = (GLib.get_monotonic_time() - ts.lastTime) / 1000.0;
            this._resetTouchScroll();

            if (wasDragging) {
                ts.suppressClickUntil = GLib.get_monotonic_time() + 450000;
                if (elapsedMs < 100) {
                    this._startTouchInertia(vel);
                }
                let src = event.get_source();
                let inMenu = src && !src.is_finalized() && this.menu.actor.contains(src);
                // Always let BUTTON_RELEASE inside the menu propagate so St.Button ungrabs cleanly;
                // suppress outside-menu release so a swipe past the menu edge doesn't close the menu.
                return !inMenu;
            }
            return false;
        }

        return false;
    }

    _bindAppInteractions(btn, app) {
        btn.connect('clicked', () => {
            if (this._shouldSuppressClick()) return;
            if (this._contextMenuActor) {
                this._closeContextMenu();
                return;
            }
            this._launchApp(app);
        });

        btn.connect('button-release-event', (actor, event) => {
            if (event.get_button() === 3) {
                if (this._shouldSuppressClick()) return Clutter.EVENT_STOP;
                let [clickX, clickY] = event.get_coords();
                this._showAppContextMenu(clickX, clickY, app);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        btn.connect('key-press-event', (actor, event) => {
            let symbol = event.get_key_symbol();
            if (symbol === Clutter.KEY_Return || symbol === Clutter.KEY_KP_Enter || symbol === Clutter.KEY_space) {
                this._launchApp(app);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    _getPanelLauncherTargets() {
        const supportedUuids = [
            "fluent-window-list@tylerlmelton",
            "grouped-window-list@cinnamon.org"
        ];
        let targets = [];
        let seen = new Set();

        const addTarget = (inst) => {
            if (inst && !seen.has(inst)) {
                seen.add(inst);
                targets.push(inst);
            }
        };

        for (let uuid of supportedUuids) {
            let instances = AppletManager.getRunningInstancesForUuid(uuid);
            if (!instances || instances.length === 0) continue;

            if (this.panel) {
                let samePanel = instances.filter(inst => inst && inst.panel === this.panel);
                if (samePanel.length > 0) {
                    samePanel.forEach(addTarget);
                    continue;
                }
            }
            addTarget(instances[0]);
        }

        // Fall back to Cinnamon's standard PANEL_LAUNCHER role provider (e.g., panel-launchers@cinnamon.org)
        if (targets.length === 0 &&
            AppletManager.Roles && AppletManager.Roles.PANEL_LAUNCHER &&
            typeof AppletManager.get_role_provider === "function") {
            let roleProvider = AppletManager.get_role_provider(AppletManager.Roles.PANEL_LAUNCHER);
            if (roleProvider) addTarget(roleProvider);
        }

        return targets;
    }

    _canUnpinFromTarget(target) {
        if (!target) return false;
        return Boolean(
            (target.pinnedFavorites && typeof target.pinnedFavorites.removeFavorite === "function") ||
            (target.state && typeof target.state.trigger === "function")
        );
    }

    _isAppPinnedToPanel(target, appId) {
        if (!target || !appId) return false;
        if (target.pinnedFavorites && Array.isArray(target.pinnedFavorites._favorites)) {
            return target.pinnedFavorites._favorites.some(fav => fav && fav.id === appId);
        }
        if (target.state && typeof target.state.trigger === "function") {
            try {
                let favs = target.state.trigger('getFavorites');
                if (Array.isArray(favs)) {
                    return favs.some(fav => fav && fav.id === appId);
                }
            } catch (e) {
                // Target does not expose getFavorites
            }
        }
        return false;
    }

    _pinAppToPanel(appId, targets = null) {
        let launcherTargets = (Array.isArray(targets) && targets.length > 0)
            ? targets
            : this._getPanelLauncherTargets();

        if (launcherTargets.length > 0) {
            let pinnedAny = false;
            for (let target of launcherTargets) {
                if (!target) continue;
                if (this._isAppPinnedToPanel(target, appId)) {
                    pinnedAny = true;
                    continue;
                }
                try {
                    if (typeof target.acceptNewLauncher === "function") {
                        target.acceptNewLauncher(appId);
                        pinnedAny = true;
                    } else if (target.pinnedFavorites && typeof target.pinnedFavorites.addFavorite === "function") {
                        target.pinnedFavorites.addFavorite({ appId: appId, app: null, pos: -1 });
                        pinnedAny = true;
                    } else if (target.state && typeof target.state.trigger === "function") {
                        target.state.trigger('addFavorite', { appId: appId, app: null, pos: -1 });
                        pinnedAny = true;
                    }
                } catch (e) {
                    global.logError("Eleven Menu failed to pin app to panel target: " + e);
                }
            }
            if (pinnedAny) return true;
        }

        try {
            let schemaSource = Gio.SettingsSchemaSource.get_default();
            if (schemaSource && schemaSource.lookup('org.cinnamon.panel-launchers', true)) {
                let launcherSettings = new Gio.Settings({ schema_id: 'org.cinnamon.panel-launchers' });
                let launchers = launcherSettings.get_strv('launcher-list');
                if (!launchers.includes(appId)) {
                    launchers.push(appId);
                    launcherSettings.set_strv('launcher-list', launchers);
                }
                return true;
            }
        } catch (e) {
            global.logError("Eleven Menu failed to add app to panel-launchers: " + e);
        }
        return false;
    }

    _unpinAppFromPanel(targets, appId) {
        let launcherTargets = Array.isArray(targets) ? targets : (targets ? [targets] : []);
        let unpinnedAny = false;
        for (let target of launcherTargets) {
            if (!target || !this._isAppPinnedToPanel(target, appId)) continue;
            try {
                if (target.pinnedFavorites && typeof target.pinnedFavorites.removeFavorite === "function") {
                    target.pinnedFavorites.removeFavorite(appId);
                    unpinnedAny = true;
                } else if (target.state && typeof target.state.trigger === "function") {
                    target.state.trigger('removeFavorite', appId);
                    unpinnedAny = true;
                }
            } catch (e) {
                global.logError("Eleven Menu failed to unpin app from panel target: " + e);
            }
        }
        return unpinnedAny;
    }

    _showAppContextMenu(clickX, clickY, app) {
        this._closeContextMenu();

        let box = new St.BoxLayout({
            vertical: true,
            style_class: 'eleven-context-box',
            reactive: true
        });

        let appId = app.get_id();
        let isFav = this.favorites.isFavorite(appId);

        box.add_actor(this._createContextItem(
            isFav ? "Unpin from Start" : "Pin to Start",
            () => {
                if (this.favorites.isFavorite(appId)) {
                    this.favorites.removeFavorite(appId);
                } else {
                    this.favorites.addFavorite(appId);
                }
                this._refreshCurrentView();
            }
        ));

        if (Main.gpu_offload_supported) {
            box.add_actor(this._createContextItem("Run with Dedicated GPU", () => {
                this.menu.close();
                app.launch_offloaded(0, [], -1);
            }));
        }

        let panelTargets = this._getPanelLauncherTargets();
        let allPinnedToPanel = panelTargets.length > 0 &&
            panelTargets.every(target => this._isAppPinnedToPanel(target, appId));
        let canUnpinFromPanel = allPinnedToPanel &&
            panelTargets.every(target => this._canUnpinFromTarget(target));

        box.add_actor(this._createContextItem(
            canUnpinFromPanel ? "Remove from Panel" : "Add to Panel",
            () => {
                if (canUnpinFromPanel) {
                    this._unpinAppFromPanel(panelTargets, appId);
                } else {
                    this._pinAppToPanel(appId, panelTargets);
                }
            }
        ));

        box.add_actor(this._createContextItem("Add to Desktop", () => {
            let desktopDir = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP);
            let srcPath = app.get_app_info().get_filename();
            if (desktopDir && srcPath) {
                let destFile = Gio.File.new_for_path(`${desktopDir}/${appId}`);
                let srcFile = Gio.File.new_for_path(srcPath);
                srcFile.copy(destFile, Gio.FileCopyFlags.OVERWRITE, null, null);
                GLib.chmod(destFile.get_path(), 0o755);
            }
        }));

        let appInfo = app && app.get_app_info ? app.get_app_info() : null;
        let desktopFile = appInfo && appInfo.get_filename ? appInfo.get_filename() : null;
        if (desktopFile && GLib.file_test("/usr/bin/cinnamon-remove-application", GLib.FileTest.EXISTS)) {
            box.add_actor(this._createContextItem("Uninstall", () => {
                this._closeContextMenu();
                this.menu.close();
                Main.Util.spawnCommandLine("/usr/bin/cinnamon-remove-application " + GLib.shell_quote(desktopFile));
            }));
        }

        let [ok, localX, localY] = this._menuContainer.transform_stage_point(clickX, clickY);
        if (!ok) {
            localX = 40;
            localY = 40;
        }

        let posX = Math.min(Math.round(localX + 4), 350);
        let posY = Math.max(Math.round(localY + 4), 10);

        this._menuContainer.add_actor(box);
        box.set_position(posX, posY);
        this._contextMenuActor = box;
    }

    _showPowerMenu() {
        this._closeContextMenu();

        let box = new St.BoxLayout({
            vertical: true,
            style_class: 'eleven-context-box',
            reactive: true
        });
        box._isPowerMenu = true;

        let actions = [
            { label: "Lock", icon: "system-lock-screen-symbolic", cmd: "cinnamon-screensaver-command --lock" },
            { label: "Suspend", icon: "system-suspend-symbolic", cmd: "systemctl suspend" },
            { label: "Restart", icon: "system-reboot-symbolic", cmd: "cinnamon-session-quit --reboot" },
            { label: "Log Out", icon: "system-log-out-symbolic", cmd: "cinnamon-session-quit --logout --no-prompt" },
            { label: "Shut Down", icon: "system-shutdown-symbolic", cmd: "cinnamon-session-quit --power-off" }
        ];

        actions.forEach(act => {
            box.add_actor(this._createPowerContextItem(act.label, act.icon, () => {
                this.menu.close();
                Main.Util.spawnCommandLine(act.cmd);
            }));
        });

        this._menuContainer.add_actor(box);

        let [, natWidth] = box.get_preferred_width(-1);
        let [, natHeight] = box.get_preferred_height(-1);
        let [btnX, btnY] = this._powerBtn.get_transformed_position();
        let [btnW] = this._powerBtn.get_transformed_size();
        let [ok, localX, localY] = this._menuContainer.transform_stage_point(btnX + btnW, btnY);

        let posX = ok ? Math.max(10, Math.round(localX - natWidth)) : 380;
        let posY = ok ? Math.max(10, Math.round(localY - natHeight - 6)) : 260;
        box.set_position(posX, posY);

        this._contextMenuActor = box;
    }

    _createPowerContextItem(labelText, iconName, callback) {
        let btn = new St.Button({
            style_class: 'eleven-context-item',
            reactive: true,
            can_focus: true,
            x_align: St.Align.START
        });
        let row = new St.BoxLayout({ style: 'spacing: 10px;' });
        row.add_actor(new St.Icon({
            icon_name: iconName,
            icon_type: St.IconType.SYMBOLIC,
            icon_size: 16
        }));
        row.add_actor(new St.Label({
            text: labelText,
            y_align: Clutter.ActorAlign.CENTER
        }));
        btn.set_child(row);

        btn.connect('clicked', () => {
            this._closeContextMenu();
            callback();
        });
        return btn;
    }

    _createContextItem(labelText, callback) {
        let btn = new St.Button({
            label: labelText,
            style_class: 'eleven-context-item',
            reactive: true,
            can_focus: true,
            x_align: St.Align.START
        });
        btn.connect('clicked', () => {
            this._closeContextMenu();
            callback();
        });
        return btn;
    }

    _closeContextMenu() {
        if (this._contextMenuActor) {
            this._contextMenuActor.destroy();
            this._contextMenuActor = null;
        }
    }

    _createGridTile(app) {
        let btn = new St.Button({
            style_class: 'eleven-grid-tile',
            reactive: true,
            can_focus: true
        });
        let box = new St.BoxLayout({ vertical: true });
        let icon = app.create_icon_texture(Number(this.pinnedIconSize) || 36);
        icon.set_x_align(Clutter.ActorAlign.CENTER);

        let label = new St.Label({
            text: app.get_name(),
            style_class: 'eleven-grid-label'
        });
        label.clutter_text.set_line_wrap(true);
        label.clutter_text.set_ellipsize(3);

        box.add_actor(icon);
        box.add_actor(label);
        btn.set_child(box);

        this._bindAppInteractions(btn, app);
        return btn;
    }

    _createRecentFileItem(recentInfo) {
        let btn = new St.Button({
            style_class: 'eleven-rec-item',
            reactive: true,
            can_focus: true,
            x_align: St.Align.START
        });
        let box = new St.BoxLayout({ style: 'spacing: 10px;' });

        let gicon = recentInfo.get_gicon();
        let icon = new St.Icon({
            gicon: gicon,
            icon_size: 28
        });
        box.add_actor(icon);

        let textBox = new St.BoxLayout({ vertical: true });
        let nameLabel = new St.Label({ text: recentInfo.get_display_name() });
        nameLabel.set_style("font-weight: bold; font-size: 9.5pt;");
        nameLabel.clutter_text.set_ellipsize(3);

        let subLabel = new St.Label({ text: "Recent file" });
        subLabel.set_style("font-size: 8pt; opacity: 0.7;");

        textBox.add_actor(nameLabel);
        textBox.add_actor(subLabel);
        box.add_actor(textBox);
        btn.set_child(box);

        let openRecent = () => {
            if (this._shouldSuppressClick()) return;
            this.menu.close();
            Gio.AppInfo.launch_default_for_uri(recentInfo.get_uri(), null);
        };

        btn.connect('clicked', openRecent);
        btn.connect('key-press-event', (actor, event) => {
            let sym = event.get_key_symbol();
            if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter || sym === Clutter.KEY_space) {
                openRecent();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return btn;
    }

    _createRecommendedAppItem(app) {
        let btn = new St.Button({
            style_class: 'eleven-rec-item',
            reactive: true,
            can_focus: true,
            x_align: St.Align.START
        });
        let box = new St.BoxLayout({ style: 'spacing: 10px;' });
        box.add_actor(app.create_icon_texture(28));

        let textBox = new St.BoxLayout({ vertical: true });
        let nameLabel = new St.Label({ text: app.get_name() });
        nameLabel.set_style("font-weight: bold; font-size: 9.5pt;");
        let subLabel = new St.Label({ text: app.get_description() || "Quick access" });
        subLabel.set_style("font-size: 8pt; opacity: 0.7;");
        subLabel.clutter_text.set_ellipsize(3);

        textBox.add_actor(nameLabel);
        textBox.add_actor(subLabel);
        box.add_actor(textBox);
        btn.set_child(box);

        this._bindAppInteractions(btn, app);
        return btn;
    }

    _createListItem(app) {
        let btn = new St.Button({
            style_class: 'eleven-list-item',
            reactive: true,
            can_focus: true,
            x_align: St.Align.START
        });
        btn.set_x_expand(true);

        let box = new St.BoxLayout({ style: 'spacing: 12px;' });
        box.add_actor(app.create_icon_texture(Number(this.allAppsIconSize) || 24));

        let label = new St.Label({
            text: app.get_name(),
            y_align: Clutter.ActorAlign.CENTER
        });
        box.add_actor(label);
        btn.set_child(box);

        this._bindAppInteractions(btn, app);
        return btn;
    }

    _createSettingListItem(setting) {
        let btn = new St.Button({
            style_class: 'eleven-list-item',
            reactive: true,
            can_focus: true,
            x_align: St.Align.START
        });
        btn.set_x_expand(true);

        let box = new St.BoxLayout({ style: 'spacing: 12px;' });
        let iconSize = Number(this.allAppsIconSize) || 24;
        let icon = new St.Icon({
            icon_name: setting.icon || 'preferences-system-symbolic',
            icon_type: St.IconType.SYMBOLIC,
            icon_size: iconSize,
            y_align: Clutter.ActorAlign.CENTER
        });
        box.add_actor(icon);

        let textBox = new St.BoxLayout({ vertical: true, y_align: Clutter.ActorAlign.CENTER });
        textBox.set_x_expand(true);

        let titleLabel = new St.Label({ text: setting.title });
        titleLabel.clutter_text.set_ellipsize(3);
        textBox.add_actor(titleLabel);

        if (setting.breadcrumb) {
            let subLabel = new St.Label({
                text: setting.breadcrumb,
                style_class: 'eleven-setting-subtitle'
            });
            subLabel.clutter_text.set_ellipsize(3);
            textBox.add_actor(subLabel);
        }

        box.add_actor(textBox);
        btn.set_child(box);

        btn.connect('clicked', () => {
            if (this._shouldSuppressClick()) return;
            if (this._contextMenuActor) {
                this._closeContextMenu();
                return;
            }
            this._launchSetting(setting);
        });

        btn.connect('key-press-event', (actor, event) => {
            let symbol = event.get_key_symbol();
            if (symbol === Clutter.KEY_Return || symbol === Clutter.KEY_KP_Enter || symbol === Clutter.KEY_space) {
                this._launchSetting(setting);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return btn;
    }

    _launchSetting(setting) {
        this._closeContextMenu();
        if (!this.menu || !this.menu.isOpen) return;
        this.menu.close();
        let cmd = setting.cliArg
            ? `cinnamon-settings ${GLib.shell_quote(setting.cliArg)}`
            : "cinnamon-settings";
        Main.Util.spawnCommandLine(cmd);
    }

    _launchApp(app) {
        this._closeContextMenu();
        if (!this.menu || !this.menu.isOpen) return;
        this.menu.close();
        app.open_new_window(-1);
    }

    on_applet_removed_from_panel() {
        this._willUnmount = true;
        this._stopTouchInertia();
        this._resetTouchScroll();
        if (this._calcCopyTimeoutId) {
            GLib.source_remove(this._calcCopyTimeoutId);
            this._calcCopyTimeoutId = 0;
        }
        if (this._pressBounceTimeoutId) {
            GLib.source_remove(this._pressBounceTimeoutId);
            this._pressBounceTimeoutId = 0;
        }
        this._closeContextMenu();
        Main.keybindingManager.removeHotKey("eleven-menu-toggle");
        if (this._appsChangedId) this.appSys.disconnect(this._appsChangedId);
        if (this._favChangedId) this.favorites.disconnect(this._favChangedId);
        if (this._cinnamonThemeId) this._cinnamonThemeSettings.disconnect(this._cinnamonThemeId);
        if (this._gtkThemeId) this._gtkThemeSettings.disconnect(this._gtkThemeId);
        if (this._themeManagerId) Main.themeManager.disconnect(this._themeManagerId);
        if (this._portalSettings && this._portalColorSchemeId) {
            this._portalSettings.disconnect(this._portalColorSchemeId);
        }
        if (this._terminalSettings && this._terminalExecChangedId) {
            this._terminalSettings.disconnect(this._terminalExecChangedId);
        }
        this.settings.finalize();
    }
}

function main(metadata, orientation, panelHeight, instanceId) {
    return new ElevenMenuApplet(metadata, orientation, panelHeight, instanceId);
}
