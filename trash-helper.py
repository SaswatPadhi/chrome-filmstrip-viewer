#!/usr/bin/env python3
"""Filmstrip Viewer helper: a Chrome native messaging host.

Chrome doesn't let extensions change files outside a folder you pick in its own
dialog, and never lets them near your Trash. The viewer asks this small program
instead. It can:

* move pictures and videos to the desktop Trash the way file managers do
  (freedesktop.org Trash spec), put them back, or delete them permanently;
* rename them, move or copy them to another folder, and create folders;
* rotate JPEG photos losslessly by updating their Exif orientation;
* list folders (for the "Move to" dialog) and show a file in the file manager.

It only ever acts on picture, RAW and video files given by absolute path, and Chrome
only lets the Filmstrip Viewer extension talk to it (allowed_origins in its manifest).
Nothing is ever printed to stdout except replies: stdout is Chrome's channel.
"""
import errno
import json
import os
import random
import shutil
import string
import struct
import subprocess
import sys
import time
from urllib.parse import quote, unquote

VERSION = 2
IMAGE_EXT = {
    "jpg", "jpeg", "jpe", "jfif", "pjpeg", "pjp", "png", "apng", "gif",
    "webp", "avif", "bmp", "ico", "cur", "svg", "jxl",
}
RAW_EXT = {
    "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "dng", "raf", "orf", "rw2",
    "rwl", "pef", "srw", "x3f", "3fr", "erf", "kdc", "dcr", "mrw", "mef", "mos", "iiq",
}
HEIC_EXT = {"heic", "heif", "hif"}
VIDEO_EXT = {"mp4", "m4v", "mov", "webm", "mkv", "ogv"}
MEDIA_EXT = IMAGE_EXT | RAW_EXT | HEIC_EXT | VIDEO_EXT
CONFLICT_POLICIES = {"check", "ask", "skip", "rename", "replace"}


# ----------------------------------------------------------------- checks
def ext_of(name):
    return name.rsplit(".", 1)[-1].lower() if "." in name.lstrip(".") else ""


def is_media_name(name):
    return ext_of(name) in MEDIA_EXT


def checked_path(path):
    if not isinstance(path, str) or not path or "\0" in path:
        raise ValueError("bad path")
    if not os.path.isabs(path):
        raise ValueError("not an absolute path")
    return os.path.normpath(path)


def checked_media(path):
    """An existing picture/RAW/video file (or a link to one), by absolute path."""
    path = checked_path(path)
    if not os.path.lexists(path):
        raise FileNotFoundError(f"{os.path.basename(path)} doesn't exist any more")
    if os.path.isdir(path) and not os.path.islink(path):
        raise ValueError(f"{os.path.basename(path)} is a folder")
    if not is_media_name(os.path.basename(path)):
        raise ValueError(f"{os.path.basename(path)} isn't a picture or video file")
    return path


def checked_dir(path):
    if isinstance(path, str) and (path == "~" or path.startswith("~/")):
        path = os.path.expanduser(path)
    path = checked_path(path)
    if not os.path.isdir(path):
        raise FileNotFoundError(f"{path} isn't a folder")
    return path


def checked_name(name, media=True):
    if not isinstance(name, str) or not name.strip():
        raise ValueError("the name is empty")
    if "/" in name or "\0" in name:
        raise ValueError("a name can't contain “/”")
    if name in (".", ".."):
        raise ValueError(f"“{name}” isn't a valid name")
    if len(name.encode("utf-8")) > 255:
        raise ValueError("the name is too long")
    if media and not is_media_name(name):
        raise ValueError(f"“{name}” doesn't end in a picture or video extension")
    return name


def temp_name(directory, tag):
    for _ in range(100):
        rand = "".join(random.choices(string.ascii_lowercase + string.digits, k=10))
        candidate = os.path.join(directory, f".fsv-{tag}-{rand}")
        if not os.path.lexists(candidate):
            return candidate
    raise RuntimeError("no free temporary name")


def free_name(directory, name):
    """“name (2).ext”, “name (3).ext”… whichever is free first."""
    stem, ext = os.path.splitext(name)
    if not ext or not is_media_name(name):
        stem, ext = name, ""
    n = 2
    while os.path.lexists(os.path.join(directory, f"{stem} ({n}){ext}")):
        n += 1
    return f"{stem} ({n}){ext}"


def same_file(a, b):
    try:
        return os.path.samefile(a, b)
    except OSError:
        return False


# ----------------------------------------------------------------- moving
def move(src, dest):
    """Move one file; across drives copy it (with dates) and then remove the original."""
    try:
        os.rename(src, dest)                     # same drive: instant, keeps dates
    except OSError as err:
        if err.errno != errno.EXDEV:
            raise
        tmp = temp_name(os.path.dirname(dest), "move")
        try:
            shutil.copy2(src, tmp, follow_symlinks=False)
            os.replace(tmp, dest)
        except BaseException:
            try:
                os.remove(tmp)
            except OSError:
                pass
            raise
        os.remove(src)


def copy(src, dest):
    tmp = temp_name(os.path.dirname(dest), "copy")
    try:
        shutil.copy2(src, tmp)
        os.replace(tmp, dest)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


# ------------------------------------------------------------------ Trash
def data_home():
    return os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")


def trash_dir():
    trash = os.path.join(data_home(), "Trash")
    for sub in ("files", "info"):
        os.makedirs(os.path.join(trash, sub), mode=0o700, exist_ok=True)
    return trash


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
    path = checked_media(path)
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
        raise FileNotFoundError("the file is no longer in the Trash")
    dest = original
    if os.path.lexists(dest):                    # something new took its place
        dest = os.path.join(os.path.dirname(original), free_name(os.path.dirname(original), os.path.basename(original)))
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    move(src, dest)
    os.remove(info_path)
    return dest


def delete_file(path):
    os.remove(checked_media(path))


# --------------------------------------------------------- rename / move
def rename_files(items):
    """Rename several files at once. All names are checked first; the renames go via
    temporary names so swapping names works, and on any failure everything is put back."""
    if not isinstance(items, list) or not items:
        raise ValueError("nothing to rename")
    plan = []
    sources = set()
    for it in items:
        src = checked_media(it.get("path"))
        name = checked_name(it.get("name"))
        dest = os.path.join(os.path.dirname(src), name)
        plan.append((src, dest))
        sources.add(src)
    dests = [d for _, d in plan]
    if len(set(dests)) != len(dests):
        raise ValueError("two files would get the same name")
    conflicts = []
    for src, dest in plan:
        if dest != src and os.path.lexists(dest) and dest not in sources and not same_file(dest, src):
            conflicts.append(os.path.basename(dest))
    if conflicts:
        return {"ok": False, "conflicts": conflicts,
                "error": "A file with that name already exists" if len(conflicts) == 1
                else f"{len(conflicts)} of those names are already taken"}
    staged = []                                  # (temp, src, dest)
    done = []                                    # (src, dest) finished
    try:
        for src, dest in plan:
            if src == dest:
                continue
            tmp = temp_name(os.path.dirname(src), "rename")
            os.rename(src, tmp)
            staged.append((tmp, src, dest))
        while staged:
            tmp, src, dest = staged[0]
            if os.path.lexists(dest) and not same_file(dest, tmp):
                raise FileExistsError(f"{os.path.basename(dest)} appeared meanwhile")
            os.rename(tmp, dest)
            staged.pop(0)
            done.append((src, dest))
    except BaseException:
        for src, dest in reversed(done):
            try:
                os.rename(dest, src)
            except OSError:
                pass
        for tmp, src, _ in staged:
            try:
                os.rename(tmp, src)
            except OSError:
                pass
        raise
    return {"ok": True, "results": [{"path": s, "newPath": d} for s, d in plan]}


def transfer(op, paths, dest_dir, policy):
    """Move or copy files into dest_dir. With policy "check" nothing happens: the names
    already taken in dest_dir come back. With "ask" nothing happens if any name is taken
    (they come back so the user can choose skip / rename / replace), else the files go."""
    if policy not in CONFLICT_POLICIES:
        raise ValueError("bad conflict policy")
    if not isinstance(paths, list) or not paths:
        raise ValueError("no files given")
    dest_dir = checked_dir(dest_dir)
    srcs = []
    for p in paths:
        src = checked_media(p)
        if same_file(os.path.dirname(src), dest_dir):
            raise ValueError(f"{os.path.basename(src)} is already in that folder")
        srcs.append(src)
    names = [os.path.basename(s) for s in srcs]
    if len(set(names)) != len(names):
        raise ValueError("two files have the same name")
    if policy in ("check", "ask"):
        taken = [n for n in names if os.path.lexists(os.path.join(dest_dir, n))]
        if policy == "check":
            return {"ok": True, "conflicts": taken, "writable": os.access(dest_dir, os.W_OK | os.X_OK)}
        if taken:
            return {"ok": False, "conflicts": taken}
    if not os.access(dest_dir, os.W_OK | os.X_OK):
        raise PermissionError(f"you can't add files to {dest_dir}")
    results = []
    for src in srcs:
        name = os.path.basename(src)
        dest = os.path.join(dest_dir, name)
        try:
            if os.path.lexists(dest):
                if policy == "skip":
                    results.append({"path": src, "skipped": True})
                    continue
                if policy == "rename":
                    dest = os.path.join(dest_dir, free_name(dest_dir, name))
                elif os.path.isdir(dest) and not os.path.islink(dest):
                    raise IsADirectoryError(f"a folder called {name} is in the way")
            if op == "move":
                move(src, dest)
            else:
                copy(src, dest)
            results.append({"path": src, "dest": dest})
        except Exception as err:                 # report this file, carry on with the rest
            results.append({"path": src, "error": f"{type(err).__name__}: {err}"})
    return {"ok": True, "results": results}


def move_back(pairs):
    """Undo a move: put files back where they came from (without overwriting anything)."""
    results = []
    for pair in pairs if isinstance(pairs, list) else []:
        try:
            src = checked_media(pair.get("from"))
            dest = checked_path(pair.get("to"))
            if not is_media_name(os.path.basename(dest)):
                raise ValueError("bad destination")
            if os.path.lexists(dest):
                dest = os.path.join(os.path.dirname(dest), free_name(os.path.dirname(dest), os.path.basename(dest)))
            move(src, dest)
            results.append({"path": src, "dest": dest})
        except Exception as err:
            results.append({"path": pair.get("from") if isinstance(pair, dict) else None, "error": f"{type(err).__name__}: {err}"})
    return {"ok": True, "results": results}


def make_dir(parent, name):
    parent = checked_dir(parent)
    name = checked_name(name, media=False)
    path = os.path.join(parent, name)
    os.mkdir(path)
    return path


def list_dir(path, hidden):
    path = checked_dir(path)
    folders = []
    media = 0
    with os.scandir(path) as it:
        for k, entry in enumerate(it):
            if k > 20000:
                break
            if not hidden and entry.name.startswith("."):
                continue
            try:
                if entry.is_dir():
                    folders.append(entry.name)
                elif is_media_name(entry.name):
                    media += 1
            except OSError:
                continue
    parent = os.path.dirname(path) if path != "/" else None
    return {"ok": True, "dir": path, "parent": parent, "folders": folders, "files": media,
            "writable": os.access(path, os.W_OK | os.X_OK), "home": os.path.expanduser("~")}


# ---------------------------------------------------- lossless JPEG rotation
CW = {1: 6, 6: 3, 3: 8, 8: 1, 2: 7, 7: 4, 4: 5, 5: 2}   # what an orientation becomes turned 90° right
CCW = {v: k for k, v in CW.items()}


def turn(orientation, turns):
    o = orientation if orientation in CW else 1
    table = CW if turns > 0 else CCW
    for _ in range(abs(turns) % 4):
        o = table[o]
    return o


def jpeg_segments(data):
    """(marker, start, length) of each header segment before the image data."""
    out = []
    p = 2
    while p + 4 <= len(data):
        if data[p] != 0xFF:
            break
        m = data[p + 1]
        if m == 0xFF:
            p += 1
            continue
        if m == 0x01 or 0xD0 <= m <= 0xD8:
            p += 2
            continue
        if m in (0xD9, 0xDA):
            break
        length = (data[p + 2] << 8) | data[p + 3]
        if length < 2:
            break
        out.append((m, p, length))
        p += 2 + length
    return out


def exif_segment(orientation):
    tiff = b"MM\x00\x2a" + struct.pack(">I", 8) + struct.pack(">H", 1)
    tiff += struct.pack(">HHIHH", 0x0112, 3, 1, orientation, 0) + struct.pack(">I", 0)
    body = b"Exif\x00\x00" + tiff
    return b"\xff\xe1" + struct.pack(">H", len(body) + 2) + body


def rotated_jpeg(data, turns):
    """The JPEG bytes turned by `turns` quarter turns (positive = clockwise) by
    changing only its orientation tag. Returns (bytes, new orientation)."""
    if data[:3] != b"\xff\xd8\xff":
        raise ValueError("isn't a JPEG file")
    segs = jpeg_segments(data)
    exif = next(((s, n) for m, s, n in segs if m == 0xE1 and data[s + 4:s + 10] == b"Exif\x00\x00"), None)
    if exif is None:
        new = turn(1, turns)
        seg = exif_segment(new)
        at = 2
        if segs and segs[0][0] == 0xE0 and segs[0][1] == 2:   # keep JFIF's APP0 first
            at = 2 + 2 + segs[0][2]
        return data[:at] + seg + data[at:], new
    start, length = exif
    T = start + 10                                 # TIFF header
    end = start + 2 + length
    order = data[T:T + 2]
    if order not in (b"II", b"MM"):
        raise ValueError("the photo's Exif data is damaged")
    E = "<" if order == b"II" else ">"
    buf = bytearray(data)
    ifd0 = struct.unpack_from(E + "I", buf, T + 4)[0]
    if ifd0 < 8 or T + ifd0 + 2 > end:
        raise ValueError("the photo's Exif data is damaged")
    count = struct.unpack_from(E + "H", buf, T + ifd0)[0]
    if T + ifd0 + 2 + count * 12 + 4 > end:
        raise ValueError("the photo's Exif data is damaged")
    for k in range(count):
        e = T + ifd0 + 2 + k * 12
        tag, typ, n = struct.unpack_from(E + "HHI", buf, e)
        if tag != 0x0112 or n != 1 or typ not in (3, 4):
            continue
        old = struct.unpack_from(E + ("H" if typ == 3 else "I"), buf, e + 8)[0]
        new = turn(old, turns)
        struct.pack_into(E + ("H" if typ == 3 else "I"), buf, e + 8, new)
        update_xmp(buf, segs, new)
        return bytes(buf), new
    # No orientation tag: write a new IFD0 (old entries + orientation) at the end of the
    # Exif block. Everything else stays where it was, so every other offset stays valid.
    new = turn(1, turns)
    entries = [bytes(buf[T + ifd0 + 2 + k * 12:T + ifd0 + 14 + k * 12]) for k in range(count)]
    entries.append(struct.pack(E + "HHI", 0x0112, 3, 1) + struct.pack(E + "HH", new, 0))
    entries.sort(key=lambda b: struct.unpack_from(E + "H", b)[0])
    nxt = struct.unpack_from(E + "I", buf, T + ifd0 + 2 + count * 12)[0]
    tiff = bytearray(buf[T:end])
    if len(tiff) % 2:
        tiff += b"\x00"
    new_off = len(tiff)
    tiff += struct.pack(E + "H", len(entries)) + b"".join(entries) + struct.pack(E + "I", nxt)
    struct.pack_into(E + "I", tiff, 4, new_off)
    body = b"Exif\x00\x00" + bytes(tiff)
    if len(body) + 2 > 0xFFFF:
        raise ValueError("the photo's Exif data is too large to change")
    seg = b"\xff\xe1" + struct.pack(">H", len(body) + 2) + body
    out = bytearray(data[:start]) + seg + data[end:]
    update_xmp(out, jpeg_segments(bytes(out)), new)
    return bytes(out), new


XMP_ID = b"http://ns.adobe.com/xap/1.0/\x00"


def update_xmp(buf, segs, orientation):
    """Keep an XMP tiff:Orientation (if any) in step, in place."""
    for m, s, n in segs:
        if m != 0xE1 or bytes(buf[s + 4:s + 4 + len(XMP_ID)]) != XMP_ID:
            continue
        seg = bytes(buf[s:s + 2 + n])
        for pre in (b'tiff:Orientation="', b"<tiff:Orientation>"):
            i = seg.find(pre)
            if i >= 0 and seg[i + len(pre):i + len(pre) + 1].isdigit():
                j = s + i + len(pre)
                if not chr(buf[j + 1]).isdigit():
                    buf[j] = ord(str(orientation))


def rotate_file(path, turns):
    path = checked_media(path)
    if turns not in (-1, 1, 2, -2):
        raise ValueError("bad rotation")
    real = os.path.realpath(path)
    with open(real, "rb") as fh:
        data = fh.read()
    out, orientation = rotated_jpeg(data, turns)
    tmp = temp_name(os.path.dirname(real), "rotate")
    try:
        with open(tmp, "wb") as fh:
            fh.write(out)
            fh.flush()
            os.fsync(fh.fileno())
        shutil.copymode(real, tmp)
        os.replace(tmp, real)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise
    st = os.stat(real)
    return {"path": path, "orientation": orientation, "size": st.st_size, "mtime": int(st.st_mtime)}


# ------------------------------------------------------------- file manager
def file_uri(path):
    return "file://" + quote(path, safe="/")


def reveal(path):
    """Show a file in the file manager, selected if possible."""
    path = checked_media(path)
    uri = file_uri(path)
    quiet = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    tries = [
        ("gdbus", ["gdbus", "call", "--session", "--dest", "org.freedesktop.FileManager1",
                   "--object-path", "/org/freedesktop/FileManager1",
                   "--method", "org.freedesktop.FileManager1.ShowItems", f"['{uri}']", "''"]),
        ("dbus-send", ["dbus-send", "--session", "--print-reply", "--dest=org.freedesktop.FileManager1",
                       "--type=method_call", "/org/freedesktop/FileManager1",
                       "org.freedesktop.FileManager1.ShowItems", f"array:string:{uri}", "string:"]),
    ]
    for method, cmd in tries:
        if not shutil.which(cmd[0]):
            continue
        try:
            if subprocess.run(cmd, timeout=8, **quiet).returncode == 0:
                return {"ok": True, "method": method}
        except (OSError, subprocess.TimeoutExpired):
            continue
    if shutil.which("xdg-open"):
        subprocess.Popen(["xdg-open", os.path.dirname(path)], start_new_session=True, **quiet)
        return {"ok": True, "method": "xdg-open"}
    raise RuntimeError("couldn't find a way to open the file manager")


# ---------------------------------------------------------------- protocol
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


def each(fn, values, key):
    """Run fn on each value, collecting per-item results instead of stopping at the first error."""
    out = []
    for v in values if isinstance(values, list) else []:
        try:
            out.append({key: v, **fn(v)})
        except Exception as err:
            out.append({key: v, "error": f"{type(err).__name__}: {err}"})
    return out


def handle(msg):
    op = msg.get("op")
    if op == "ping":
        cache = os.environ.get("XDG_CACHE_HOME") or os.path.join(os.path.expanduser("~"), ".cache")
        return {"ok": True, "version": VERSION, "home": os.path.expanduser("~"), "cacheHome": cache}
    if op == "trash":
        if "paths" in msg:
            return {"ok": True, "results": each(lambda p: {"trashName": trash_file(p)}, msg.get("paths"), "path")}
        return {"ok": True, "trashName": trash_file(msg.get("path"))}
    if op == "restore":
        if "trashNames" in msg:
            return {"ok": True, "results": each(lambda n: {"path": restore_file(n)}, msg.get("trashNames"), "trashName")}
        return {"ok": True, "path": restore_file(msg.get("trashName"))}
    if op == "delete":
        if "paths" in msg:
            return {"ok": True, "results": each(lambda p: delete_file(p) or {}, msg.get("paths"), "path")}
        delete_file(msg.get("path"))
        return {"ok": True}
    if op == "rename":
        return rename_files(msg.get("items"))
    if op in ("move", "copy"):
        return transfer(op, msg.get("paths"), msg.get("dest"), msg.get("onConflict", "ask"))
    if op == "moveBack":
        return move_back(msg.get("pairs"))
    if op == "mkdir":
        return {"ok": True, "path": make_dir(msg.get("dir"), msg.get("name"))}
    if op == "listdir":
        return list_dir(msg.get("dir"), bool(msg.get("hidden")))
    if op == "rotate":
        turns = msg.get("turns")
        return {"ok": True, "results": each(lambda p: rotate_file(p, turns), msg.get("paths"), "path")}
    if op == "reveal":
        return reveal(msg.get("path"))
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
