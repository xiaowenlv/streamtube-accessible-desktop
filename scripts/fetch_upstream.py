#!/usr/bin/env python3
"""Fetch the pinned UI-independent Rust backend from Avaneesh-Inamdar/Stream-Tube-Desktop (MIT, v1.2.5 / 2468493)."""
import os
import shutil
import subprocess
import tempfile
import urllib.error
import urllib.request

UPSTREAM_URL = "https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop.git"
UPSTREAM_COMMIT = "2468493e86e70fa14d23c27f92e32deb1de17172"

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DST = os.path.join(ROOT, "src-tauri", "src")
HLS_DST = os.path.join(ROOT, "ui", "hls.min.js")
HLS_VERSION = "1.7.5"
HLS_URLS = [
    f"https://cdn.jsdelivr.net/npm/hls.js@{HLS_VERSION}/dist/hls.min.js",
    f"https://unpkg.com/hls.js@{HLS_VERSION}/dist/hls.min.js",
]
HLS_MIN_BYTES = 100 * 1024

CORS_HEADERS = (
    "Access-Control-Allow-Origin: *\\r\\n"
    "Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges\\r\\n"
)

def copy_file(src_root: str, rel_src: str, rel_dst: str) -> None:
    dst = os.path.join(SRC_DST, rel_dst)
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copy2(os.path.join(src_root, rel_src), dst)

def patch_proxy_cors(path: str, add_options: bool = False) -> None:
    """Add CORS headers to the loopback proxy so WebView2 (<audio>/<video>/<track>/hls.js) can read all responses."""
    text = open(path, encoding="utf-8").read()

    # 1. Patch all single-block responses ending with Connection: close\r\n\r\n
    #    (serve_playlist, /s/ streams, /p/ cached media, 403/404/416/502 errors).
    needle = "Connection: close\\r\\n\\r\\n"
    if "Access-Control-Allow-Origin:" not in text and needle in text:
        text = text.replace(needle, CORS_HEADERS + needle)

    # 2. CRITICAL: relay_pass() formats its response header in multiple steps and does NOT
    #    contain "Connection: close\r\n\r\n" — so step 1 missed ALL /p/ HLS media segments!
    relay_needle = "HTTP/1.1 {status} {}\\r\\nContent-Type: {}\\r\\nConnection: close\\r\\n"
    relay_repl = (
        "HTTP/1.1 {status} {}\\r\\nContent-Type: {}\\r\\n"
        + CORS_HEADERS
        + "Connection: close\\r\\n"
    )
    if relay_needle in text:
        text = text.replace(relay_needle, relay_repl)

    # 3. Replace serve_pass()'s 302 redirect fallback with 502 Bad Gateway so WebView2 hls.js
    #    gets a retryable HTTP status instead of a CORS-blocked redirect to googlevideo.com.
    if add_options:
        redirect_block = (
            'let Some(r) = open_pass(url, range) else {\n'
            "        // Same fallback as for playlists: redirect the segment to mpv's\n"
            "        // libcurl instead of returning 502 when our agent cannot reach the CDN.\n"
            '        write!(conn, "HTTP/1.1 302 Found\\r\\nLocation: {url}\\r\\nContent-Length: 0\\r\\n'
            + CORS_HEADERS
            + 'Connection: close\\r\\n\\r\\n")?;'
        )
        redirect_repl = (
            'let Some(r) = open_pass(url, range) else {\n'
            "        // Return 502 so WebView2 hls.js can retry instead of following a CORS-blocked 302.\n"
            '        write!(conn, "HTTP/1.1 502 Bad Gateway\\r\\nContent-Length: 0\\r\\n'
            + CORS_HEADERS
            + 'Connection: close\\r\\n\\r\\n")?;'
        )
        if redirect_block in text:
            text = text.replace(redirect_block, redirect_repl, 1)

    # 4. Handle CORS preflight OPTIONS requests with headers commonly sent by hls.js / WebView2.
    if add_options and 'if method == "OPTIONS"' not in text:
        anchor = 'if crate::perf::on() {\n        eprintln!("[proxy] {method} {path} range={range:?}");\n    }'
        options_handler = (
            'if method == "OPTIONS" {\n'
            '        return conn.write_all(b"HTTP/1.1 204 No Content\\r\\n'
            'Access-Control-Allow-Origin: *\\r\\n'
            'Access-Control-Allow-Methods: GET, HEAD, OPTIONS\\r\\n'
            'Access-Control-Allow-Headers: Range, Content-Type, Accept, Origin\\r\\n'
            'Access-Control-Max-Age: 86400\\r\\n'
            'Content-Length: 0\\r\\nConnection: close\\r\\n\\r\\n");\n'
            '    }\n    '
        )
        if anchor in text:
            text = text.replace(anchor, options_handler + anchor, 1)

    with open(path, "w", encoding="utf-8") as f:
        f.write(text)

def fetch_hls_js() -> None:
    """Download vendored hls.min.js into ui/hls.min.js using stdlib only."""
    if os.path.isfile(HLS_DST) and os.path.getsize(HLS_DST) > HLS_MIN_BYTES:
        print(f"ui/hls.min.js already present ({os.path.getsize(HLS_DST)} bytes); skipping download.")
        return

    os.makedirs(os.path.dirname(HLS_DST), exist_ok=True)
    errors = []
    for url in HLS_URLS:
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "streamtube-accessible-desktop-build/1.0"},
            )
            with urllib.request.urlopen(req, timeout=30) as resp:
                status = getattr(resp, "status", 200)
                if status != 200:
                    raise RuntimeError(f"HTTP {status}")
                data = resp.read()
            if len(data) <= HLS_MIN_BYTES:
                raise RuntimeError(f"unexpectedly small payload ({len(data)} bytes)")
            if data.lstrip()[:1] == b"<":
                raise RuntimeError("received HTML content instead of JavaScript")
            tmp_path = HLS_DST + ".tmp"
            with open(tmp_path, "wb") as f:
                f.write(data)
            os.replace(tmp_path, HLS_DST)
            print(f"Downloaded hls.js v{HLS_VERSION} ({len(data)} bytes) from {url} -> {HLS_DST}")
            return
        except (urllib.error.URLError, TimeoutError, RuntimeError, OSError) as exc:
            errors.append(f"{url}: {exc}")

    raise RuntimeError(
        f"Failed to download hls.min.js v{HLS_VERSION} (> {HLS_MIN_BYTES} bytes). Errors: "
        + " | ".join(errors)
    )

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

    fetch_hls_js()

if __name__ == "__main__":
    main()
