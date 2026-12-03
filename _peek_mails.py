import sqlite3
c = sqlite3.connect("instance/dev.db")
print("tables", [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%mail%'")])
try:
    rows = c.execute(
        "SELECT id, from_email, subject, length(content_html), length(content_text) FROM received_emails WHERE lower(from_email) LIKE '%crunchy%' OR lower(subject) LIKE '%crunchy%' ORDER BY id DESC LIMIT 10"
    ).fetchall()
    print("rows", len(rows))
    for r in rows:
        print(r)
except Exception as e:
    print("err", e)
