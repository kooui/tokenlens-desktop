"""生成 README 用的截图。需要：pip install playwright + 本机 chromium。
   用法：TL_CHROME=<chrome.exe> python tests/shots.py [输出目录]"""
import asyncio, os, sys
from playwright.async_api import async_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else "docs/screenshots"
URL = os.environ.get("TL_URL", "http://127.0.0.1:7331/")
EXE = os.environ.get("TL_CHROME") or None
SHOTS = [("overview", "总览"), ("quota", "余量"), ("detail", "工具与模型"), ("settings", "设置")]

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path=EXE)
        for scheme in ("dark", "light"):
            pg = await b.new_page(viewport={"width": 1400, "height": 900},
                                  device_scale_factor=2, color_scheme=scheme)
            await pg.goto(URL, wait_until="networkidle")
            await pg.wait_for_timeout(900)
            for key, _ in SHOTS:
                await pg.click(f'.nav-item[data-view="{key}"]')
                await pg.wait_for_timeout(650)
                path = f"{OUT}/{scheme}-{key}.png"
                await pg.screenshot(path=path, full_page=True)
                print("wrote", path)
            await pg.close()
        await b.close()

asyncio.run(main())
