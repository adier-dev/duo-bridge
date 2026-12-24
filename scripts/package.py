"""Build a shareable Windows zip without configuration, user data or CLI binaries."""
from __future__ import annotations

import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent.parent
version = json.loads((root / "package.json").read_text("utf-8"))["version"]
prefix = f"duo-bridge-{version}"
archive = root / f"双端协作-v{version}-Windows.zip"

members = set("""
.gitignore .prettierrc.json package.json package-lock.json tsconfig.json README.md
打开双端协作.cmd 安装双端协作.cmd 检查双端连接.cmd Codex卡片开关.cmd
dist/THIRD_PARTY_NOTICES.txt dist/bridge.mjs dist/panel.html
docs/技术与验收.md .gitattributes
""".split())
members.add("LICENSE")
trees = {
    "src": {".ts", ".html", ".css"},
    "scripts": {".mjs", ".py", ".ps1"},
    "tests": {".mjs"},
    "packaging": {".yaml", ".svg", ".json", ".md"},
    "release": {".yaml", ".svg", ".json", ".md", ".txt", ".html", ".mjs"},
}
for folder, allowed in trees.items():
    for item in (root / folder).rglob("*"):
        if item.is_file() and item.suffix in allowed:
            members.add(item.relative_to(root).as_posix())

for host in ("codex", "antigravity"):
    base = root / "release" / host / "plugins" / "duo-bridge"
    assert json.loads((base / "plugin.json").read_text("utf-8"))["version"] == version
    for name in ("bridge.mjs", "panel.html"):
        assert (base / "dist" / name).read_bytes() == (root / "dist" / name).read_bytes()
    assert (base / "skills/duo-bridge/SKILL.md").is_file()
    assert (base / "THIRD_PARTY_NOTICES.txt").is_file()
    assert (base / "LICENSE").read_bytes() == (root / "LICENSE").read_bytes()
    members.add((base / "LICENSE").relative_to(root).as_posix())
assert "release/codex/.agents/plugins/marketplace.json" in members
assert "release/antigravity/plugins/duo-bridge/mcp_config.json" in members
assert "release/codex/plugins/duo-bridge/mcp.json" in members

for member in members:
    p = root / member
    if not p.is_file() or p.resolve() != p.absolute() or not p.resolve().is_relative_to(root):
        raise ValueError("Missing or linked entry: " + member)
    if any(s in p.parts for s in [".reports", ".tools", "node_modules", ".git", ".env", "__pycache__"]):
        raise ValueError("Unexpected member: " + member)
    if p.suffix != ".png":
        text = p.read_text("utf-8").replace("\\", "/").lower()
        if str(Path.home().resolve().as_posix()).lower() in text or str(root.as_posix()).lower() in text:
            raise ValueError("Local path found in " + member)

with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=9) as output:
    for member in sorted(members):
        output.write(root / member, f"{prefix}/{member}")

with ZipFile(archive, "r") as package:
    assert package.testzip() is None
    assert len(package.namelist()) == len(members)
    for member in members:
        assert package.read(f"{prefix}/{member}") == (root / member).read_bytes()

digest = hashlib.sha256(archive.read_bytes()).hexdigest()
summary = f"{digest}  {archive.name}\n"
archive.with_suffix(".zip.sha256").write_text(summary, encoding="utf-8")
print(f"Verified {len(members)} entries, {archive.stat().st_size:,} bytes")
print(summary.strip())
