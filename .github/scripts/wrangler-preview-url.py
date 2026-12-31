#!/usr/bin/env python3
"""Print the first Preview URL from `wrangler preview --json` stdout."""

import json
import sys

text = sys.stdin.read()
start, end = text.find("{"), text.rfind("}")
if start < 0 or end < start:
    raise SystemExit("wrangler preview did not print JSON")
data = json.loads(text[start : end + 1])
urls = (data.get("preview") or {}).get("urls") or data.get("preview_urls") or []
if not urls:
    raise SystemExit("wrangler preview JSON had no URL")
print(urls[0])
