# PC 版（Hanpu.exe）に入っている部品のライセンスを 1 つの文書にまとめる
# 使い方: python3 tools/make_licenses.py LICENSES.txt   （Rust の cargo と、tools/node_modules が要る）
import json, os, re, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__)); PC = os.path.join(HERE, "..", "pc")
meta = json.loads(subprocess.run(["cargo", "metadata", "--format-version", "1", "--locked", "--filter-platform", "x86_64-pc-windows-msvc", "--manifest-path", os.path.join(PC, "Cargo.toml")], check=True, capture_output=True).stdout)
pk, nodes = {p["id"]: p for p in meta["packages"]}, {n["id"]: n for n in meta["resolve"]["nodes"]}
root = meta["resolve"]["root"]; seen, todo = set(), [root]
while todo:   # 作るときだけの道具（build・dev）と、作るときに働くだけの物（proc-macro）は、exe に入らないので外す
    for d in nodes[todo.pop()]["deps"]:
        if d["pkg"] in seen or not any(k["kind"] is None for k in d["dep_kinds"]) or any("proc-macro" in t["kind"] for t in pk[d["pkg"]]["targets"]): continue
        seen.add(d["pkg"]); todo.append(d["pkg"])
NAME = re.compile(r"^(licen[sc]e|copying|notice|copyright|unlicense)", re.I)
def texts(dir_):
    r = []
    for f in sorted(os.listdir(dir_)):
        p = os.path.join(dir_, f)
        if NAME.match(f) and os.path.isfile(p): r.append(open(p, encoding="utf-8", errors="replace").read().strip())
        elif f.lower() in ("licenses", "license") and os.path.isdir(p): r += [open(os.path.join(p, g), encoding="utf-8", errors="replace").read().strip() for g in sorted(os.listdir(p)) if os.path.isfile(os.path.join(p, g))]
    return r
MIT = 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.'
parts, none = [], []   # (名前, 版, ライセンス, 場所, 文)
for i in seen:
    p = pk[i]; t = texts(os.path.dirname(p["manifest_path"]))
    if not t and p.get("license_file"): t = [open(os.path.join(os.path.dirname(p["manifest_path"]), p["license_file"]), encoding="utf-8", errors="replace").read().strip()]
    if not t:
        none.append(p["name"]); who = ", ".join(re.sub(r"\s*<.*?>", "", a) for a in p["authors"]) or f"The {p['name']} authors"
        if "MIT" in (p["license"] or ""): t = [f"MIT License\n\nCopyright (c) {who}\n\n{MIT}"]
    parts.append((p["name"], p["version"], p["license"] or "", p["repository"] or "", t))
for n in ("react", "react-dom", "scheduler"):
    d = os.path.join(HERE, "node_modules", n); j = json.load(open(os.path.join(d, "package.json"), encoding="utf-8")); parts.append((n, j["version"], j["license"], "https://github.com/facebook/react", texts(d)))
d = os.path.join(HERE, "node_modules", "jsqr"); j = json.load(open(os.path.join(d, "package.json"), encoding="utf-8")); parts.append(("jsQR", j["version"], j["license"], "https://github.com/cozmo/jsQR", texts(d)))
# 文が入っていない部品: 同じ作者の部品（同じ置き場所）か、同じライセンスの部品の文を使う
for k, (n, v, l, r, t) in enumerate(parts):
    if not t: parts[k] = (n, v, l, r, next((q[4] for q in parts if q[4] and q[3] == r), None) or next((q[4] for q in parts if q[4] and q[2] == l), []))
# webview2-com-sys に入っている、Microsoft の読み込み用の部品
parts.append(("Microsoft Edge WebView2 SDK (WebView2Loader)", "", "BSD-3-Clause", "https://www.nuget.org/packages/Microsoft.Web.WebView2", ["""Copyright (C) Microsoft Corporation. All rights reserved.

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

   * Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
   * Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.
   * The name of Microsoft Corporation, or the names of its contributors may not be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE."""]))
parts.sort(key=lambda x: (x[0].lower(), x[1])); same = {}
for n, v, l, r, t in parts:
    for x in t: same.setdefault(re.sub(r"\s+", " ", x), (x, []))[1].append(f"{n} {v}".strip())
out = ["頒布レジ（PC 版）で使っている部品と、そのライセンス", "", "同じ文のライセンスは、まとめて 1 回だけ載せています。", "", "== 部品の一覧 ==", ""]
out += [f"{n} {v}  {l}  {r}".rstrip() for n, v, l, r, _ in parts] + ["", "== ライセンスの文 =="]
for x, who in sorted(same.values(), key=lambda y: y[1][0].lower()): out += ["", "-" * 78, ", ".join(who), "-" * 78, "", x]
open(sys.argv[1], "w", encoding="utf-8", newline="\r\n").write("\ufeff" + "\n".join(out) + "\n")
print(len(parts), "部品 /", len(same), "種類の文 /", os.path.getsize(sys.argv[1]) // 1024, "KB / 文が入っていなかった:", ", ".join(none) or "なし", "/ 文が無い:", [n for n, _, _, _, t in parts if not t])
