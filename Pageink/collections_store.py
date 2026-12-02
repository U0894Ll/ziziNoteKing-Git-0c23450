import io
import re
import uuid
from contextlib import closing

from PIL import Image, ImageOps


def initialize(con):
    con.executescript("""
        CREATE TABLE IF NOT EXISTS book_groups(id TEXT PRIMARY KEY, name TEXT COLLATE NOCASE UNIQUE, color TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS group_members(group_id TEXT, book TEXT, PRIMARY KEY(group_id, book));
        CREATE INDEX IF NOT EXISTS member_books ON group_members(book);
        CREATE TABLE IF NOT EXISTS shelf_wallpaper(id INTEGER PRIMARY KEY, revision TEXT NOT NULL,
            opacity INTEGER NOT NULL, image BLOB NOT NULL);
        CREATE TABLE IF NOT EXISTS custom_covers(book TEXT PRIMARY KEY, revision TEXT NOT NULL, image BLOB NOT NULL);
    """)


def extras(db):
    with closing(db()) as con:
        groups = {r[0]: dict(id=r[0], name=r[1], color=r[2], books=[]) for r in
                  con.execute("SELECT id,name,color FROM book_groups ORDER BY rowid")}
        for group, book in con.execute("SELECT group_id,book FROM group_members ORDER BY group_id,book"):
            groups[group]["books"].append(book)
        row = con.execute("SELECT revision,opacity FROM shelf_wallpaper WHERE id=1").fetchone()
        covers = dict(con.execute("SELECT book,revision FROM custom_covers"))
    return dict(groups=list(groups.values()), covers=covers, wallpaper=dict(revision=row[0],opacity=row[1]) if row else None)


def update_group(db, body):
    op = body["op"]
    with closing(db()) as con, con:
        con.execute("BEGIN IMMEDIATE")
        if op == "members":
            book = body["book"]
            if not con.execute("SELECT 1 FROM books WHERE id=?", (book,)).fetchone():
                raise ValueError("书籍不存在")
            for group in set(body["add"]):
                if not con.execute("SELECT 1 FROM book_groups WHERE id=?", (group,)).fetchone():
                    raise ValueError("分组已被移除，请重新打开")
                con.execute("INSERT OR IGNORE INTO group_members VALUES(?,?)", (group,book))
            con.executemany("DELETE FROM group_members WHERE group_id=? AND book=?",((g,book) for g in body["remove"]))
            return True
        gid = body.get("id")
        if op != "create" and not con.execute("SELECT 1 FROM book_groups WHERE id=?", (gid,)).fetchone():
            raise ValueError("分组不存在")
        if op == "delete":
            con.execute("DELETE FROM group_members WHERE group_id=?", (gid,))
            con.execute("DELETE FROM book_groups WHERE id=?", (gid,))
            return True
        name = str(body["name"]).strip()
        color = str(body["color"])
        if not name or len(name)>40 or not re.fullmatch(r"#[0-9a-fA-F]{6}",color):
            raise ValueError("请输入 1 到 40 个字的组名并选择颜色")
        if con.execute("SELECT 1 FROM book_groups WHERE name=? AND id!=?",(name,gid or "")).fetchone():
            raise ValueError("已经有同名分组")
        if op == "create":
            gid = uuid.uuid4().hex
            con.execute("INSERT INTO book_groups VALUES(?,?,?)",(gid,name,color))
        elif op == "edit":
            con.execute("UPDATE book_groups SET name=?,color=? WHERE id=?",(name,color,gid))
        else:
            raise ValueError("未知分组操作")
        return gid


def image_upload(stream, size, bounds):
    if not 0 < size <= 32*1024*1024:
        raise ValueError("请选择 32 MB 以内的图片")
    data=stream.read(size)
    if len(data)!=size:
        raise ValueError("图片传输不完整")
    with Image.open(io.BytesIO(data)) as src:
        if src.width*src.height>60_000_000:
            raise ValueError("图片过大，请先缩小尺寸")
        src.thumbnail(bounds)
        rgba=ImageOps.exif_transpose(src).convert("RGBA")
        base=Image.new("RGB",rgba.size,"white")
        base.paste(rgba,mask=rgba.getchannel("A"))
        buf=io.BytesIO()
        base.save(buf,"JPEG",quality=90,optimize=True)
    return buf.getvalue()


def set_cover(db, book, op, stream, size):
    with closing(db()) as con, con:
        if not con.execute("SELECT 1 FROM books WHERE id=?", (book,)).fetchone():
            raise ValueError("书籍不存在")
        if op=="reset":
            con.execute("DELETE FROM custom_covers WHERE book=?",(book,))
        elif op=="image":
            image=image_upload(stream,size,(1100,1500))
            con.execute("INSERT OR REPLACE INTO custom_covers VALUES(?,?,?)",(book,uuid.uuid4().hex,image))
        else:
            raise ValueError("未知封面操作")
    return True


def set_wallpaper(db, stream, size, opacity, op):
    if not 0 <= opacity <= 100:
        raise ValueError("不透明度应为 0 到 100")
    with closing(db()) as con, con:
        if op == "remove":
            con.execute("DELETE FROM shelf_wallpaper WHERE id=1")
        elif op == "opacity":
            con.execute("UPDATE shelf_wallpaper SET opacity=? WHERE id=1",(opacity,))
        elif op == "image":
            image=image_upload(stream,size,(3200,3200))
            con.execute("INSERT OR REPLACE INTO shelf_wallpaper VALUES(1,?,?,?)",
                        (uuid.uuid4().hex,opacity,image))
        else:
            raise ValueError("未知背景操作")
    return True
