#!/usr/bin/env python3
"""Filmstrip Viewer trash helper: a Chrome native messaging host.

Chrome doesn't let extensions touch your Trash folder, so the viewer asks this small
program to do it. It moves pictures to the desktop Trash the way file managers do
(freedesktop.org Trash spec), so they can be restored from there. It can also put a
picture back from the Trash, or delete one permanently.

It only ever acts on existing image files given by absolute path, and Chrome only lets
the Filmstrip Viewer extension talk to it (see allowed_origins in its manifest).
"""
import errno
import json
import os
import shutil
import struct
import sys
import time
from urllib.parse import quote, unquote

VERSION = 1
IMAGE_EXT = {
    "jpg", "jpeg", "jpe", "jfif", "pjpeg", "pjp", "png", "apng", "gif",
    "webp", "avif", "bmp", "ico", "cur", "svg", "jxl",
}


def trash_dir():
    base = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
    trash = os.path.join(base, "Trash")
    for sub in ("files", "info"):
        os.makedirs(os.path.join(trash, sub), mode=0o700, exist_ok=True)
    return trash


def checked_image(path):
    if not isinstance(path, str) or not os.path.isabs(path):
        raise ValueError("not an absolute path")
    path = os.path.normpath(path)
    if not os.path.lexists(path):
        raise FileNotFoundError(f"{path} doesn't exist")
    if os.path.isdir(path) and not os.path.islink(path):
        raise ValueError(f"{path} is a folder")
    name = os.path.basename(path)
    ext = name.rsplit(".", 1)[-1].lower() if "." in name.lstrip(".") else ""
    if ext not in IMAGE_EXT:
        raise ValueError(f"{name} isn't an image file")
    return path


def move(src, dest):
    try:
        os.rename(src, dest)                     # same drive: instant, keeps dates
    except OSError as err:
        if err.errno != errno.EXDEV:
            raise
        shutil.move(src, dest)                   # another drive: copy (with dates), then remove


def reserve_name(trash, name):
    """Pick a free name in the Trash, like GIO does ("IMG_1.2.jpg"), and claim it by
    creating its .trashinfo file atomically."""
    for n in range(1, 100000):
        if n == 1:
            candidate = name
        else:
            dot = name.find(".")
            candidate = f"{name[:dot]}.{n}{name[dot:]}" if dot > 0 else f"{name}.{n}"
        if os.path.lexists(os.path.join(trash, "files", candidate)):
            continue
        try:
            fd = os.open(os.path.join(trash, "info", candidate + ".trashinfo"),
                         os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            continue
        return candidate, fd
    raise RuntimeError("no free name in the Trash")


def trash_file(path):
    path = checked_image(path)
    trash = trash_dir()
    name, fd = reserve_name(trash, os.path.basename(path))
    info_path = os.path.join(trash, "info", name + ".trashinfo")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write("[Trash Info]\n")
            fh.write(f"Path={quote(path)}\n")
            fh.write(f"DeletionDate={time.strftime('%Y-%m-%dT%H:%M:%S')}\n")
        move(path, os.path.join(trash, "files", name))
    except BaseException:
        try:
            os.remove(info_path)
        except OSError:
            pass
        raise
    return name


def restore_file(name):
    if not isinstance(name, str) or not name or "/" in name or name in (".", ".."):
        raise ValueError("bad Trash entry name")
    trash = trash_dir()
    info_path = os.path.join(trash, "info", name + ".trashinfo")
    src = os.path.join(trash, "files", name)
    original = None
    with open(info_path, encoding="utf-8") as fh:
        for line in fh:
            if line.startswith("Path="):
                original = unquote(line[5:].rstrip("\n"))
    if not original or not os.path.isabs(original):
        raise ValueError("the Trash entry has no original location")
    if not os.path.lexists(src):
        raise FileNotFoundError("the picture is no longer in the Trash")
    dest = original
    if os.path.lexists(dest):                    # something new took its place
        stem, ext = os.path.splitext(original)
        n = 2
        while os.path.lexists(f"{stem} ({n}){ext}"):
            n += 1
        dest = f"{stem} ({n}){ext}"
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    move(src, dest)
    os.remove(info_path)
    return dest


def delete_file(path):
    os.remove(checked_image(path))


def read_message():
    raw = sys.stdin.buffer.read(4)
    if len(raw) < 4:
        return None
    size = struct.unpack("=I", raw)[0]
    return json.loads(sys.stdin.buffer.read(size).decode("utf-8"))


def send(obj):
    data = json.dumps(obj).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("=I", len(data)))
    sys.stdout.buffer.write(data)
    sys.stdout.buffer.flush()


def handle(msg):
    op = msg.get("op")
    if op == "ping":
        return {"ok": True, "version": VERSION}
    if op == "trash":
        return {"ok": True, "trashName": trash_file(msg.get("path"))}
    if op == "restore":
        return {"ok": True, "path": restore_file(msg.get("trashName"))}
    if op == "delete":
        delete_file(msg.get("path"))
        return {"ok": True}
    return {"ok": False, "error": f"unknown request {op!r}"}


def main():
    while True:
        msg = read_message()
        if msg is None:
            break
        try:
            send(handle(msg))
        except Exception as err:                 # report, don't crash: Chrome shows our message
            send({"ok": False, "error": f"{type(err).__name__}: {err}"})


if __name__ == "__main__":
    main()
