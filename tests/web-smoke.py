import argparse
import csv
import json
import re
from playwright.sync_api import sync_playwright, expect


def check(base):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            channel="chrome", headless=True,
            args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        page = browser.new_page(viewport={"width": 1440, "height": 900})
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        assert page.goto(base).ok
        for button in page.locator(".tab-btn").all():
            button.click()
            expect(page.locator("#" + button.get_attribute("data-tab"))).to_be_visible()
        frame = page.frame_locator('iframe[src="breadboard.html"]')
        expect(frame.locator("#board-buttons button")).to_have_count(8)
        page.locator('[data-tab="tab-sim"]').click()
        page.locator('[onclick="simStep(2)"]').click()
        reset = page.locator('[onclick="simReset()"]')
        reset.focus()
        page.keyboard.press("Space")
        expect(page.locator("#sim-state-name")).to_contain_text("S0")
        assert page.goto(base + "breadboard.html").ok
        expect(page.locator("#board-buttons button")).to_have_count(8)
        for button in page.locator("#board-buttons button").all():
            button.click()
            expect(page.locator("#wire-rows tr").first).to_be_visible()
        page.locator("#wire-search").fill("W25")
        page.locator("#wire-search").press("Enter")
        expect(page.locator("#selected-wire")).to_contain_text("W25")
        page.locator("#done-wire").click()
        expect(page.locator("#wire-progress")).to_contain_text("1 /")
        expect(page.locator("#print-boards .print-board")).to_have_count(8)
        page.locator("#local-components summary").click()
        expect(page.locator("#component-positions li").first).to_be_visible()
        layout = json.loads(page.request.get(base + "breadboard-layout.json").body())
        assert sum(1 for chip in layout["ics"] if chip["reused"]) == 7
        with page.expect_download() as download:
            page.locator("#cut-sheet").click()
        with download.value.path().open(encoding="utf-8-sig", newline="") as sheet:
            rows = list(csv.reader(sheet))[1:]
        assert len(rows) == len(layout["wires"]) and len({row[0] for row in rows}) == len(rows)
        cut_lengths = page.locator("#print-boards .wiring-table .length").all_text_contents()
        assert sum(length != "—" for length in cut_lengths) == len(rows)
        for asset in ("LAGUS3_Quartus.zip", "LAGUS3.bdf", "Waveform.vwf", "LAGUS3.msim.vcd", "LAGUS3-Breadboard.pdf", "TEST-RESULTS.md"):
            assert page.request.get(base + asset).ok, asset
        page.locator("#show-3d").click()
        expect(page.locator("#view-3d canvas")).to_be_visible(timeout=20000)
        page.locator("#wire-mode").select_option("single")
        page.locator("#show-2d").click()
        expect(page.locator("#board-drawing polyline")).to_have_count(1)
        page.clock.install()
        page.locator("#play-n").click()
        page.clock.run_for(5500)
        expect(page.locator("#bench-readout")).to_contain_text("LED_N 1")
        page.locator("#play-c").click()
        page.clock.run_for(7300)
        expect(page.locator("#bench-readout")).to_contain_text("LED_C 1")
        page.locator("#play-n").click()
        page.locator("#bench-reset").click()
        page.clock.run_for(700)
        expect(page.locator("#bench-key")).to_have_attribute("aria-pressed", "false")
        expect(page.locator("#bench-readout")).to_contain_text("STATE S0")
        key = page.locator("#bench-key")
        key.dispatch_event("keydown", {"code": "Space"})
        page.locator("#bench-reset").dispatch_event("click")
        expect(key).to_have_attribute("aria-pressed", "true")
        key.dispatch_event("keyup", {"code": "Space"})
        expect(key).to_have_attribute("aria-pressed", "false")
        assert not errors, errors
        page.close()
        mobile = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        mobile.route(re.compile(r".*three\.module\.js.*"), lambda route: route.abort())
        mobile.add_init_script("localStorage.setItem('lagus3-breadboard-wires-v1', '{')")
        assert mobile.goto(base + "breadboard.html").ok
        expect(mobile.locator("#board-buttons button")).to_have_count(8)
        assert mobile.evaluate("document.documentElement.scrollWidth === innerWidth")
        mobile.locator("#show-3d").click()
        expect(mobile.locator("#view-message")).to_contain_text("ใช้ผัง 2D")
        expect(mobile.locator("#wire-rows tr").first).to_be_visible()
        browser.close()
    print("Browser checks passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("base")
    check(parser.parse_args().base.rstrip("/") + "/")
