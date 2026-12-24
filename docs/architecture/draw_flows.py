#!/usr/bin/env python3
"""One map per flow (docs/architecture/flows/*.svg), in the same style as v1.svg: only the boxes the
flow touches, arrows numbered in order. Run: docs/architecture/render.sh"""
import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from draw import arrow, box, svg  # also redraws v1

OUT = os.path.join(os.path.dirname(__file__), "flows")
os.makedirs(OUT, exist_ok=True)
def save(name, w, h, title, sub, parts):
    open(os.path.join(OUT, name + ".svg"), "w").write(svg(w, h, title, sub, "".join(parts)))

app = lambda x, y, sub="Claude, ChatGPT": box(x, y, "AI app", sub, "slate", icons=("chat",))
check = lambda x, y: box(x, y, "Token check", "src/index.ts", "indigo", icons=("shield",), kind="part")
notes = lambda x, y: box(x, y, "Notes service", "notes.service.ts", "indigo", icons=("folder",), kind="part")
tokens = lambda x, y: box(x, y, "Token service", "OAuth library", "indigo", icons=("key",), kind="part")
kv = lambda x, y: box(x, y, "KV", "grants and tokens", "red", icons=("key",))
d1 = lambda x, y, sub, caption=None: box(x, y, "D1", sub, "red", caption, icons=("database",))

# 1. connect
save("1-connect", 1180, 520, "Flow 1 · Connect an app", "Once per app. Three questions, asked in order: who is this app, do you agree, and are you the owner?", [
    app(80, 110), box(80, 280, "Your browser", "consent page", "slate", icons=("globe",)),
    box(500, 280, "Sign-in pages", "auth.controller.ts", "indigo", icons=("user",), kind="part"),
    box(920, 110, "The app's website", "says who the app is", "slate", icons=("globe",), kind="api"),
    box(920, 280, "GitHub", "says who you are", "slate", icons=("github",), kind="api"),
    tokens(500, 420), kv(920, 420),
    arrow([(150, 174), (150, 280)], "1. opens /authorize", at=0.3, flow="connect"),
    arrow([(610, 280), (610, 142), (920, 142)], "2. who is this app?", at=0.4, flow="connect"),
    arrow([(300, 298), (500, 298)], "3. you agree", at=0.46, flow="connect"),
    arrow([(720, 312), (920, 312)], "4. who are you?", at=0.45, flow="connect"),
    arrow([(610, 344), (610, 420)], "5. owner? save a grant", at=0.42, flow="connect"),
    arrow([(500, 328), (300, 328)], "6. one-time code", at=0.45, flow="connect"),
    arrow([(250, 280), (250, 174)], "6. code", at=0.3, flow="connect"),
    arrow([(80, 142), (44, 142), (44, 452), (500, 452)], "7. swaps the code for tokens", at=0.5, flow="connect"),
    arrow([(720, 452), (920, 452)], "8. stored", at=0.45, flow="connect"),
])

# 2. use a tool
save("2-use-a-tool", 1180, 480, "Flow 2 · Use a tool", "Every request is checked from the start again, so cutting an app off works on its very next request.", [
    box(40, 240, "AI app", "Claude, ChatGPT", "slate", icons=("chat",), w=190),
    box(400, 240, "Token check", "src/index.ts", "indigo", icons=("shield",), kind="part", w=190),
    box(400, 96, "KV", "grants, tokens", "red", icons=("key",), w=190),
    box(700, 240, "MCP tools", "mcp.service.ts", "indigo", icons=("box",), kind="part", w=180),
    box(970, 240, "Notes service", "notes.service.ts", "indigo", kind="part", w=170),
    box(970, 380, "D1", "notes, cut-off apps", "red", w=170),
    arrow([(230, 257), (400, 257)], "1. tool + token", at=0.46, flow="use"),
    arrow([(495, 240), (495, 160)], "2. valid? the owner's?", at=0.45, flow="use"),
    arrow([(495, 304), (495, 412), (970, 412)], "3. was this app cut off?", at=0.45, flow="use"),
    arrow([(590, 272), (700, 272)], "4. run", at=0.42, flow="use"),
    arrow([(880, 272), (970, 272)], "5", at=0.42, flow="use"),
    arrow([(1055, 304), (1055, 380)], "6. SQL", at=0.4, flow="use"),
    arrow([(400, 287), (230, 287)], "7. text", at=0.45, flow="use"),
])

# 3. save a change
save("3-save-a-change", 1180, 440, "Flow 3 · Two apps change the same note", "Both read version 3. Only one of them can write version 4, so no change is lost without anyone noticing.", [
    app(40, 110, "Claude, read version 3"), app(40, 300, "ChatGPT, read version 3"), notes(480, 205),
    '<rect x="884" y="88" width="256" height="296" rx="10" class="g"/><text x="898" y="372" class="gl">ONE TRANSACTION: ALL OR NOTHING</text>',
    d1(902, 118, "adds the row: version 4"), d1(902, 278, "updates the search index"),
    arrow([(260, 142), (560, 142), (560, 205)], "1. write, I read version 3", at=0.45, flow="use"),
    arrow([(700, 222), (800, 222), (800, 150), (902, 150)], "2", at=0.5, flow="use"),
    arrow([(700, 246), (800, 246), (800, 310), (902, 310)], "2", at=0.5, flow="use"),
    arrow([(260, 320), (560, 320), (560, 269)], "3. write, I read version 3", at=0.45, flow="care"),
    arrow([(620, 269), (620, 350), (260, 350)], "4. refused: read it again", at=0.55, flow="care"),
])

# 4. cut an app off
save("4-cut-an-app-off", 1180, 420, "Flow 4 · Cut an app off", "D1 goes first because KV takes a while to forget. The list in D1 has the last word.", [
    box(40, 110, "Your terminal", "npm run access", "slate", icons=("terminal",)),
    d1(500, 110, "list of cut-off apps"), kv(500, 230),
    app(40, 320), check(920, 230),
    arrow([(260, 142), (500, 142)], "1. add it to the list", at=0.46, flow="care"),
    arrow([(150, 174), (150, 262), (500, 262)], "2. delete its grants", at=0.55, flow="care"),
    arrow([(260, 352), (1030, 352), (1030, 294)], "3. the app tries again", at=0.5, flow="use"),
    arrow([(1030, 230), (1030, 142), (720, 142)], "4. on the list: refused", at=0.5, flow="use"),
])
print("flows ok")
