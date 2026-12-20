#!/usr/bin/env python3
import argparse
import glob
import json
import os
import re
import sys

import gi
gi.require_version("Gtk", "3.0")
from gi.repository import Gio, Gtk


def find_config_file(uuid_name, instance_id=None):
    config_dir = os.path.expanduser(f"~/.config/cinnamon/spices/{uuid_name}")
    if instance_id:
        candidate = os.path.join(config_dir, f"{instance_id}.json")
        if os.path.exists(candidate):
            return candidate
    files = sorted(glob.glob(os.path.join(config_dir, "*.json")))
    return files[0] if files else None


def clean_exec(exec_str):
    if not exec_str:
        return ""
    return re.sub(r"\s+%[fFuUdDnNickvm]", "", exec_str).strip()


def get_icon_name(app_info):
    icon = app_info.get_icon()
    if icon is None:
        return "application-x-executable"
    if isinstance(icon, Gio.ThemedIcon):
        names = icon.get_names()
        return names[0] if names else "application-x-executable"
    if isinstance(icon, Gio.FileIcon):
        return icon.get_file().get_path() or "application-x-executable"
    return icon.to_string() or "application-x-executable"


def escape_markup(text):
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )


class AppPickerDialog(Gtk.Window):
    def __init__(self, config_path, target_key, title_text):
        super().__init__(title=title_text)
        self.config_path = config_path
        self.target_key = target_key
        self.set_default_size(460, 520)
        self.set_border_width(12)
        self.set_position(Gtk.WindowPosition.CENTER)

        vbox = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
        self.add(vbox)

        self.search_entry = Gtk.SearchEntry()
        self.search_entry.set_placeholder_text("Search installed applications...")
        self.search_entry.connect("search-changed", self.on_search_changed)
        vbox.pack_start(self.search_entry, False, False, 0)

        self.store = Gtk.ListStore(str, str, str, str, str, Gio.Icon)

        apps = []
        for info in Gio.AppInfo.get_all():
            if not info.should_show():
                continue
            name = info.get_display_name() or info.get_name()
            if not name:
                continue
            desc = info.get_description() or ""
            cmd = clean_exec(info.get_commandline() or info.get_executable() or "")
            if not cmd:
                continue
            icon_name = get_icon_name(info)
            gicon = info.get_icon() or Gio.ThemedIcon.new("application-x-executable")
            blob = f"{name} {desc} {cmd}".lower()
            apps.append((name, desc, icon_name, cmd, blob, gicon))

        apps.sort(key=lambda x: x[0].lower())
        for row in apps:
            self.store.append(list(row))

        self.filter = self.store.filter_new()
        self.filter.set_visible_func(self.filter_func)

        self.treeview = Gtk.TreeView(model=self.filter)
        self.treeview.set_headers_visible(False)
        self.treeview.set_activate_on_single_click(False)
        self.treeview.connect("row-activated", self.on_row_activated)

        icon_renderer = Gtk.CellRendererPixbuf()
        icon_renderer.set_property("stock-size", Gtk.IconSize.DND)
        icon_col = Gtk.TreeViewColumn("Icon", icon_renderer, gicon=5)
        self.treeview.append_column(icon_col)

        text_renderer = Gtk.CellRendererText()
        text_col = Gtk.TreeViewColumn("Application")
        text_col.pack_start(text_renderer, True)
        text_col.set_cell_data_func(text_renderer, self.render_app_text)
        self.treeview.append_column(text_col)

        scroll = Gtk.ScrolledWindow()
        scroll.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        scroll.set_shadow_type(Gtk.ShadowType.IN)
        scroll.add(self.treeview)
        vbox.pack_start(scroll, True, True, 0)

        self.status_label = Gtk.Label(xalign=0)
        self.status_label.set_markup("<small>Double-click an app or select one and click <b>Add</b>.</small>")
        vbox.pack_start(self.status_label, False, False, 0)

        btn_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        btn_box.set_halign(Gtk.Align.END)

        close_btn = Gtk.Button(label="Close")
        close_btn.connect("clicked", lambda *_: Gtk.main_quit())
        btn_box.pack_start(close_btn, False, False, 0)

        self.add_btn = Gtk.Button(label="Add")
        self.add_btn.get_style_context().add_class("suggested-action")
        self.add_btn.connect("clicked", self.on_add_clicked)
        btn_box.pack_start(self.add_btn, False, False, 0)

        vbox.pack_start(btn_box, False, False, 0)

    def render_app_text(self, column, cell, model, iter_, data):
        name = model.get_value(iter_, 0)
        desc = model.get_value(iter_, 1)
        safe_name = escape_markup(name)
        if desc:
            safe_desc = escape_markup(desc)
            cell.set_property("markup", f"<b>{safe_name}</b>\n<small>{safe_desc}</small>")
        else:
            cell.set_property("markup", f"<b>{safe_name}</b>")

    def filter_func(self, model, iter_, data):
        query = self.search_entry.get_text().strip().lower()
        if not query:
            return True
        return query in model.get_value(iter_, 4)

    def on_search_changed(self, entry):
        self.filter.refilter()

    def on_row_activated(self, treeview, path, column):
        model = treeview.get_model()
        iter_ = model.get_iter(path)
        self.add_entry_from_iter(model, iter_)

    def on_add_clicked(self, button):
        selection = self.treeview.get_selection()
        model, iter_ = selection.get_selected()
        if iter_ is not None:
            self.add_entry_from_iter(model, iter_)

    def add_entry_from_iter(self, model, iter_):
        name = model.get_value(iter_, 0)
        icon_name = model.get_value(iter_, 2)
        cmd = model.get_value(iter_, 3)

        with open(self.config_path, "r", encoding="utf-8") as f:
            data = json.load(f)

        items = data.get(self.target_key, {}).get("value", [])
        items.append({
            "label": name,
            "icon": icon_name,
            "command": cmd,
        })
        data[self.target_key]["value"] = items

        with open(self.config_path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=4)

        self.status_label.set_markup(f"<small>Added <b>{escape_markup(name)}</b>.</small>")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("instance_id", nargs="?", default=None)
    parser.add_argument("--target", default="custom-context-items")
    args = parser.parse_args()

    cfg = find_config_file("eleven-menu@tylerlmelton", args.instance_id)
    if not cfg:
        sys.stderr.write("Could not find Eleven Menu instance settings JSON.\n")
        sys.exit(1)

    title = (
        "Add Installed App to Footer Quick Buttons"
        if args.target == "footer-quick-items"
        else "Add Installed App to Panel Context Menu"
    )
    win = AppPickerDialog(cfg, args.target, title)
    win.connect("destroy", Gtk.main_quit)
    win.show_all()
    win.search_entry.grab_focus()
    Gtk.main()
