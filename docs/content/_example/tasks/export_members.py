import json
import os

members = json.loads(os.environ["TASK_PAYLOAD"])["members"]
rows = [{"name": member["name"], "email": member["email"]} for member in members]
print(json.dumps({"count": len(rows), "rows": rows}))
