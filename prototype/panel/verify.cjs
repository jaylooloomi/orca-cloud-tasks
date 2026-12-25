const assert = require("node:assert/strict"),
  path = require("node:path"),
  { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const file = pathToFileURL(path.join(__dirname, "index.html")).href;
(async () => {
  const b = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
  });
  try {
    const p = await b.newPage();
    p.setDefaultTimeout(2000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("request", (r) => {
      if (!r.url().startsWith("file:")) errors.push(r.url());
    });
    const click = (q) => p.locator(q).click(),
      count = () => p.locator(".row").count(),
      text = (q) => p.locator(q).innerText(),
      draft = p.locator("#draft"),
      send = p.locator("#submit");
    async function fits() {
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        true,
      );
      assert.equal(
        await p
          .locator(".row")
          .evaluateAll((rows) => rows.every((r) => r.scrollWidth <= r.clientWidth)),
        true,
      );
    }
    async function snap(name) {
      if (process.env.SCREENSHOTS)
        await p
          .locator("main")
          .screenshot({ path: path.join(process.env.SCREENSHOTS, name + ".png") });
    }
    for (const width of [320, 455, 700]) {
      await p.setViewportSize({ width, height: 900 });
      for (const x of ["A", "B", "C"]) {
        await p.goto(file + "?variant=" + x);
        await fits();
        assert.equal(await count(), 5);
        if (width === 455 || width === 320) await snap("prototype-" + x + "-" + width);
        for (const id of ["41be9310", "d2859fe3", "120ab6de", "73c8ff90", "9e53a221"]) {
          await click("#row-" + id);
          await fits();
          assert.equal(await p.locator(".detail").count(), 1);
          if (x === "B") await click("#back");
        }
        await click("#reset");
        if (x === "B") await click("#new");
        assert(await send.isDisabled());
        await draft.fill("    ");
        if (x === "B") await click("[data-p=Codex]");
        else await p.selectOption("#pick", "Codex");
        assert(await send.isDisabled());
        await draft.fill("草稿 <img src=x onerror=alert(1)>");
        await draft.press("End");
        await draft.press("Enter");
        await draft.press("ArrowLeft");
        assert((await text("#current")).startsWith(x));
        assert((await draft.inputValue()).includes("\n"));
        await draft.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true });
        if (x !== "B") assert.equal(await count(), 5);
        await draft.fill("測試".repeat(4000));
        await fits();
        if (x === "A") {
          await draft.fill("新任務草稿");
          await click("#row-9e53a221");
          await click("[data-action=restore]");
          assert.equal(await draft.inputValue(), "新任務草稿");
          assert((await text("#result")).includes("已有草稿"));
          await click("#row-41be9310");
          await click("[data-action=terminal]");
          assert((await text("#result")).includes("不會替你確認"));
          await click("#row-d2859fe3");
          await click("[data-action=query]");
          assert((await text("#result")).includes("不要重送"));
          await click("#row-120ab6de");
          await click("[data-action=follow]");
          assert.equal(await draft.inputValue(), "");
          assert.equal(await p.locator("#pick").count(), 0);
          await draft.fill("哪項被跳過？");
          await click("#cancel");
          assert.equal(await draft.inputValue(), "新任務草稿");
          await click("#row-120ab6de");
          await click("[data-action=follow]");
          assert.equal(await draft.inputValue(), "哪項被跳過？");
          if (width === 320) await snap("prototype-follow-320");
          await p.evaluate(() => {
            document.querySelector("#submit").click();
            document.querySelector("#submit").click();
          });
          assert.equal(await count(), 5);
          assert((await text("#row-120ab6de")).includes("執行中"));
          assert.equal(await draft.inputValue(), "新任務草稿");
          await p.waitForTimeout(530);
          await click("#submit");
          assert.equal(await count(), 6);
          assert(await send.isDisabled());
          await click("#reset");
          await click("#row-9e53a221");
          await click("[data-action=restore]");
          assert((await draft.inputValue()).includes("本週變更"));
          assert.equal(await count(), 5);
        } else if (x === "B") {
          await click("#submit");
          assert.equal(await count(), 6);
          await click("#row-120ab6de");
          await click("[data-action=follow]");
          await draft.fill("再說一次");
          await p.waitForTimeout(510);
          await click("#submit");
          assert.equal(await count(), 6);
          assert((await text("#row-120ab6de")).includes("執行中"));
        } else {
          await draft.fill("示意 <img src=x onerror=alert(1)>");
          await click("#submit");
          await click("[data-action=selecttext]");
          assert(
            (await p.evaluate(() => window.getSelection().toString())).includes("請用雲端 Codex"),
          );
          assert.equal(await p.locator("img").count(), 0);
          assert.equal(await count(), 5);
          await draft.fill("新內容");
          assert.equal(await p.locator("#prepared").count(), 0);
        }
        await click("#reset");
        assert.equal(await count(), 5);
        await fits();
        console.log(width, x, "OK");
      }
    }
    await click("#next");
    assert(p.url().endsWith("variant=A"));
    await p.keyboard.press("ArrowLeft");
    assert(p.url().endsWith("variant=C"));
    assert.deepEqual(errors, []);
    console.log("All scenarios passed. No script errors or network requests.");
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
