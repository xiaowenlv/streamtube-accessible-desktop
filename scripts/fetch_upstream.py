#!/usr/bin/env python3
"""Fetch the pinned UI-independent Rust backend from Avaneesh-Inamdar/Stream-Tube-Desktop (MIT, v1.2.5 / 2468493)."""
import os
import shutil
import subprocess
import tempfile

UPSTREAM_URL = "https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop.git"
UPSTREAM_COMMIT = "2468493e86e70fa14d23c27f92e32deb1de17172"

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DST = os.path.join(ROOT, "src-tauri", "src")

CORS_HEADERS = (
    "Access-Control-Allow-Origin: *\\r\\n"
    "Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\\r\\n"
)

def copy_file(src_root: str, rel_src: str, rel_dst: str) -> None:
    dst = os.path.join(SRC_DST, rel_dst)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copy2(os.path.join(src_root, rel_src), dst)

def patch_proxy_cors(path: str, add_options: bool = False) -> None:
    """Add CORS headers to the loopback proxy so WebView2 (<audio>/<video>/<track>) can read streams cross-origin."""
    text = open(path, encoding="utf-8").read()
    # Add CORS headers before every response terminator (only if not already patched).
    needle = "Connection: close\\r\\n\\r\\n"
    if "Access-Control-Allow-Origin:" not in text and needle in text:
        text = text.replace(needle, CORS_HEADERS + needle)
    if add_options and 'if method == "OPTIONS"' not in text:
        anchor = 'if crate::perf::on() {\n        eprintln!("[proxy] {method} {path} range={range:?}");\n    }'
        options_handler = (
            'if method == "OPTIONS" {\n'
            '        return conn.write_all(b"HTTP/1.1 204 No Content\\r\\n'
            'Access-Control-Allow-Origin: *\\r\\n'
            'Access-Control-Allow-Methods: GET, HEAD, OPTIONS\\r\\n'
            'Access-Control-Allow-Headers: Range\\r\\n'
            'Content-Length: 0\\r\\nConnection: close\\r\\n\\r\\n");\n'
            '    }\n    '
        )
        if anchor in text:
            text = text.replace(anchor, options_handler + anchor, 1)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)

def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        repo = os.path.join(tmp, "upstream")
        subprocess.check_call(["git", "clone", "--no-checkout", "--depth", "1", UPSTREAM_URL, repo])
        subprocess.check_call(["git", "-C", repo, "fetch", "--depth", "1", "origin", UPSTREAM_COMMIT])
        subprocess.check_call(["git", "-C", repo, "checkout", UPSTREAM_COMMIT])

        api_src = os.path.join(repo, "src", "api")
        for r, _, files in os.walk(api_src):
            for fn in files:
                full = os.path.join(r, fn)
                rel = os.path.relpath(full, api_src)
                copy_file(repo, os.path.join("src", "api", rel), os.path.join("api", rel))

        for mod in ["store.rs", "feed.rs", "recommend.rs", "import.rs", "links.rs", "locale.rs", "display.rs", "perf.rs", "incognito.rs"]:
            copy_file(repo, os.path.join("src", mod), mod)

        inc_path = os.path.join(SRC_DST, "incognito.rs")
        text = open(inc_path, encoding="utf-8").read()
        idx = text.find("#[cfg(test)]\nmod tests")
        if idx != -1:
            with open(inc_path, "w", encoding="utf-8") as f:
                f.write(text[:idx].rstrip() + "\n")

        copy_file(repo, os.path.join("src", "downloads", "transcript.rs"), os.path.join("downloads", "transcript.rs"))
        for pmod in ["proxy.rs", "captions.rs", "aspect.rs"]:
            copy_file(repo, os.path.join("src", "player", pmod), os.path.join("player", pmod))

        # Patch loopback proxy & caption server to emit CORS headers for WebView2.
        patch_proxy_cors(os.path.join(SRC_DST, "player", "proxy.rs"), add_options=True)
        patch_proxy_cors(os.path.join(SRC_DST, "player", "captions.rs"), add_options=False)

        copy_file(repo, os.path.join("src", "i18n", "locales", "zh-CN.json"), os.path.join("i18n", "locales", "zh-CN.json"))

        print(f"Fetched Stream-Tube-Desktop ({UPSTREAM_COMMIT[:7]}) backend modules into {SRC_DST} (with WebView2 CORS patch)")

if __name__ == "__main__":
    main()
