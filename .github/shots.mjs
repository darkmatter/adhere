import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
mkdirSync("out", { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const log = [];
const url = "http://localhost:4321/adhere/";
for (const [size, width, height] of [["wide", 1440, 900], ["laptop", 1280, 720], ["tablet", 820, 1180], ["narrow", 390, 844]]) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: size === "narrow" ? 2 : 1, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await context.newPage();
  page.on("console", (m) => m.type() === "error" && log.push(`${size} console ${m.text()}`));
  page.on("pageerror", (e) => log.push(`${size} pageerror ${e.message}`));
  await page.goto(url, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `out/${size}-hero.png` });
  await page.screenshot({ path: `out/${size}-full.png`, fullPage: true });
  const facts = () => page.evaluate(() => {
    const box = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && `${Math.round(r.x)},${Math.round(r.y + scrollY)} ${Math.round(r.width)}x${Math.round(r.height)}`; };
    const pres = [...document.querySelectorAll(".samples pre")].filter((p) => getComputedStyle(p).visibility === "visible" && p.offsetHeight).map((p) => p.scrollWidth - p.clientWidth);
    return JSON.stringify({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, headline: box(".headline"), start: box(".start a"), command: box(".start p"), window: box(".samples .window"), report: box(".report"), codeOverflow: pres });
  });
  log.push(`${size} start ${await facts()}`);
  const tabs = page.locator(".samples [role=tab]");
  for (let i = 0; i < 4; i++) {
    await tabs.nth(i).click(); await page.waitForTimeout(80);
    await page.locator(".samples").screenshot({ path: `out/${size}-tab${i}.png` });
    log.push(`${size} tab${i} ${await facts()}`);
  }
  await page.keyboard.press("ArrowLeft");
  log.push(`${size} left: ${await page.evaluate(() => document.activeElement.textContent.trim() + " " + document.activeElement.getAttribute("aria-selected"))}`);
  await tabs.nth(0).click();
  const copy = page.locator(".start button");
  await copy.click(); await page.waitForTimeout(60);
  log.push(`${size} copied ${JSON.stringify(await page.evaluate(() => navigator.clipboard.readText()))} label ${await copy.getAttribute("aria-label")}`);
  await page.locator(".start").screenshot({ path: `out/${size}-copied.png` });
  await page.waitForTimeout(1700);
  log.push(`${size} label after ${await copy.getAttribute("aria-label")}`);
  await page.locator(".start a").focus();
  await page.keyboard.press("Tab"); await page.keyboard.press("Shift+Tab");
  await page.locator(".start").screenshot({ path: `out/${size}-focus.png` });
  await page.locator(".start a").click(); await page.waitForLoadState();
  log.push(`${size} went to ${page.url()}`);
  await context.close();
}
writeFileSync("out/log.txt", log.join("\n") + "\n");
console.log(log.join("\n"));
await browser.close();
