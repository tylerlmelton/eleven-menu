#!/usr/bin/python3
import glob, json, os, sys
import gi
gi.require_version("Gtk", "3.0")
gi.require_version("GdkPixbuf", "2.0")
from gi.repository import Gtk, GdkPixbuf

APPLET_DIR = os.path.dirname(os.path.abspath(__file__))
ICONS_DIR = os.path.join(APPLET_DIR, "icons")
SPICES_DIR = os.path.expanduser("~/.config/cinnamon/spices/eleven-menu@tylerlmelton")

class IconGridWindow(Gtk.Window):
    def __init__(self):
        super().__init__(title="Select Eleven Menu Panel Icon")
        self.set_default_size(460, 360)
        self.set_position(Gtk.WindowPosition.CENTER)

        vbox = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
        vbox.set_margin_top(12)
        vbox.set_margin_bottom(12)
        vbox.set_margin_start(12)
        vbox.set_margin_end(12)
        self.add(vbox)

        scroll = Gtk.ScrolledWindow()
        scroll.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        vbox.pack_start(scroll, True, True, 0)

        self.flow = Gtk.FlowBox()
        self.flow.set_valign(Gtk.Align.START)
        self.flow.set_max_children_per_line(4)
        self.flow.set_min_children_per_line(3)
        self.flow.set_selection_mode(Gtk.SelectionMode.SINGLE)
        self.flow.set_column_spacing(10)
        self.flow.set_row_spacing(10)
        self.flow.connect("child-activated", self._on_select)
        scroll.add(self.flow)

        self._populate()

    def _format_name(self, fname):
        if fname == "icon-app-launcher-symbolic.svg":
            return "Default"
        base = os.path.splitext(fname)[0]
        return base.removeprefix("distro-").removesuffix("-symbolic").replace("-", " ").replace("_", " ").title()

    def _populate(self):
        if not os.path.isdir(ICONS_DIR):
            return
        files = sorted(f for f in os.listdir(ICONS_DIR) if f.lower().endswith((".svg", ".png")))
        for fname in files:
            box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
            box.set_margin_top(8)
            box.set_margin_bottom(8)
            box.set_margin_start(8)
            box.set_margin_end(8)

            path = os.path.join(ICONS_DIR, fname)
            try:
                pb = GdkPixbuf.Pixbuf.new_from_file_at_scale(path, 36, 36, True)
                img = Gtk.Image.new_from_pixbuf(pb)
            except Exception:
                img = Gtk.Image.new_from_icon_name("image-missing", Gtk.IconSize.DIALOG)

            lbl = Gtk.Label(label=self._format_name(fname))
            lbl.set_max_width_chars(14)
            lbl.set_ellipsize(3)

            box.pack_start(img, False, False, 0)
            box.pack_start(lbl, False, False, 0)

            child = Gtk.FlowBoxChild()
            child.icon_path = path
            child.filename = fname
            child.add(box)
            self.flow.add(child)

    def _on_select(self, flowbox, child):
        for sf in glob.glob(os.path.join(SPICES_DIR, "*.json")):
            with open(sf, "r", encoding="utf-8") as f:
                data = json.load(f)
            if "panel-icon-preset" in data and isinstance(data["panel-icon-preset"], dict):
                data["panel-icon-preset"]["value"] = child.filename
            for key, val in data.items():
                if key != "panel-icon-preset" and isinstance(val, dict) and "value" in val:
                    if any(w in key.lower() for w in ("icon", "logo")) and "size" not in key.lower():
                        val["value"] = child.icon_path
            tmp = sf + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(data, f, indent=4)
            os.replace(tmp, sf)
        sys.stdout.write(child.filename + "\n")
        sys.stdout.flush()
        self.hide()
        while Gtk.events_pending():
            Gtk.main_iteration()
        Gtk.main_quit()

if __name__ == "__main__":
    win = IconGridWindow()
    win.connect("destroy", Gtk.main_quit)
    win.show_all()
    Gtk.main()
