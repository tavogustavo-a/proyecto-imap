import sqlite3
c = sqlite3.connect("instance/dev.db")
for row in c.execute(
    "SELECT id, sender, description, pattern FROM regexes WHERE lower(description) LIKE '%crunchy%'"
):
    print("---", row[0], row[1])
    print(row[2])
    print(row[3][:180])
