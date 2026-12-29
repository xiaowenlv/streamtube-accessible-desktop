"""Fetch UI-independent Rust backend modules from Stream-Tube-Desktop v1.2.5 (commit 2468493).

Reuses real upstream source files without mocks and applies the exact minimal
GPUI-decoupling patches required for Tauri v2 + WebView2.
"""

from pathlib import Path
import shutil
import subprocess
import tempfile

UPSTREAM_URL = "https://github.com/Avaneesh-Inamdar/Stream-Tube-Desktop.git"
UPSTREAM_COMMIT = "2468493e86e70fa14d23c27f92e32deb1de17172"


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    src_out = repo_root / "src-tauri" / "src"

    with tempfile.TemporaryDirectory(prefix="streamtube-upstream-") as tmp:
        clone_dir = Path(tmp) / "upstream"
        subprocess.run(
            ["git", "clone", "--no-checkout", UPSTREAM_URL, str(clone_dir)],
            check=True,
        )
        res = subprocess.run(
            ["git", "-C", str(clone_dir), "fetch", "--depth", "1", "origin", UPSTREAM_COMMIT],
            check=False,
        )
        if res.returncode != 0:
            subprocess.run(
                ["git", "-C", str(clone_dir), "fetch", "origin", "main"],
                check=True,
            )
        subprocess.run(
            ["git", "-C", str(clone_dir), "checkout", "--detach", UPSTREAM_COMMIT],
            check=True,
        )

        up_src = clone_dir / "src"

        (src_out / "api" / "web").mkdir(parents=True, exist_ok=True)
        for p in (up_src / "api").glob("*.rs"):
            shutil.copy2(p, src_out / "api" / p.name)
        for p in (up_src / "api" / "web").glob("*.rs"):
            shutil.copy2(p, src_out / "api" / "web" / p.name)

        for name in [
            "store.rs",
            "feed.rs",
            "recommend.rs",
            "import.rs",
            "links.rs",
            "locale.rs",
            "display.rs",
            "perf.rs",
            "incognito.rs",
        ]:
            shutil.copy2(up_src / name, src_out / name)

        (src_out / "downloads").mkdir(parents=True, exist_ok=True)
        shutil.copy2(up_src / "downloads" / "transcript.rs", src_out / "downloads" / "transcript.rs")

        (src_out / "player").mkdir(parents=True, exist_ok=True)
        for name in ["proxy.rs", "captions.rs", "aspect.rs", "shorts_preload.rs", "mpv.rs"]:
            shutil.copy2(up_src / "player" / name, src_out / "player" / name)

        locales_out = src_out / "i18n" / "locales"
        locales_out.mkdir(parents=True, exist_ok=True)
        shutil.copy2(up_src / "i18n.rs", src_out / "i18n.rs")
        for p in (up_src / "i18n" / "locales").glob("*.json"):
            shutil.copy2(p, locales_out / p.name)

    i18n_path = src_out / "i18n.rs"
    i18n_text = i18n_path.read_text(encoding="utf-8")
    target = "gpui_kit::component::set_locale(language().code());"
    if target not in i18n_text:
        raise RuntimeError("Expected gpui_kit::component::set_locale line not found in i18n.rs")
    i18n_path.write_text(
        i18n_text.replace(target, "// decoupled from gpui_kit for Tauri v2 + WebView2"),
        encoding="utf-8",
    )

    incog_path = src_out / "incognito.rs"
    incog_text = incog_path.read_text(encoding="utf-8")
    incog_path.write_text(
        incog_text.replace("    use gpui_kit::AssetSource;\n", ""),
        encoding="utf-8",
    )

    print(f"Fetched and decoupled Stream-Tube-Desktop v1.2.5 ({UPSTREAM_COMMIT[:7]}) successfully.")


if __name__ == "__main__":
    main()
