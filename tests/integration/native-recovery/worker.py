#!/usr/bin/env python3
"""Synthetic stream response. A file barrier keeps the review and control in flight."""
import json
import os
from pathlib import Path
import sys
import time

home = Path(os.environ["COVEN_HOME"])
session = sys.argv[sys.argv.index("--session-id") + 1]
prompt = sys.argv[-1]
if prompt == "control" or "attempt verify.a1" in prompt:
    role = "control" if prompt == "control" else "review"
    parent = os.getppid()
    marker = home / (role + ".tmp")
    marker.write_text(json.dumps([session, os.getpid(), parent]))
    marker.rename(home / role)
    for _ in range(3000):
        if parent == 1 or os.getppid() != parent or not home.exists():
            sys.exit(2)
        if (home / "release").exists():
            break
        time.sleep(0.05)
    else:
        raise TimeoutError("fixture was never released")

print(json.dumps(dict(type="system", subtype="init", tools=[], permissionMode="plan", session_id=session)))
result = (home / "results.json").read_text() if "attempt summarize." in prompt else '{"decision":"accept","findings":[]}'
print(json.dumps(dict(type="result", subtype="success", result=result, is_error=False, session_id=session)))
