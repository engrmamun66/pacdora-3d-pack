const { chromium } = require(process.env.HOME + "/.npm/_npx/9833c18b2d85bc59/node_modules/playwright-core");
const fs = require("fs");
(async () => {
  const tag = process.argv[2];
  const O = "http://localhost:3100";
  const env = fs.readFileSync("apps/web/.env.local", "utf8").match(/^SEED_SUPERADMINS=(.*)$/m)[1].trim().replace(/^'|'$/g, "").replace(/^"(?=\[)|"$/g, "").replace(/\\"/g, '"');
  const a = JSON.parse(env)[0];
  const b = await chromium.launch({ channel: "chrome", headless: true });
  const ctx = await b.newContext({ viewport: { width: 1700, height: 1200 }, deviceScaleFactor: 2 });
  await ctx.request.post(O + "/api/auth/sign-in/email", { headers: { origin: O, "x-captcha-response": "XXXX.DUMMY.TOKEN.XXXX" }, data: { email: a.email, password: a.password } });
  const one = async (name, slug, shots) => {
    const p = await ctx.newPage();
    p.setDefaultTimeout(5000);
    p.on("console", (m) => /error|warning/.test(m.type()) && /THREE|WebGL|shader|Error/i.test(m.text()) && console.log(name, m.text().slice(0, 500)));
    p.on("pageerror", (e) => console.log(name, "PAGEERR", String(e).slice(0, 200)));
    try {
      await p.goto(`${O}/doraadmin/templates/${slug}/edit`, { waitUntil: "domcontentloaded", timeout: 40000 });
      const play = p.getByRole("button", { name: "Play the fold step by step" });
      await play.waitFor({ timeout: 25000 });
      await p.waitForTimeout(2500);
      const bar = play.locator("xpath=..");
      const wrap = bar.locator("xpath=..");
      const view = wrap.locator('[data-testid="carton-3d"]').first();
      await bar.getByRole("checkbox").first().uncheck();
      await wrap.getByRole("button", { name: "Shadow controls" }).first().click(); await p.waitForTimeout(400); console.log(name, await wrap.getByRole("button").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label")).filter((x) => /hadow|light/i.test(x ?? "")).join(" | ")));
      await p.waitForTimeout(500);
      await wrap.getByRole("button", { name: "Show shadow" }).click();
      await wrap.getByRole("button", { name: "Set the light by hand" }).click();
      const range = (el, v) => el.evaluate((e, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, String(v)); e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }, v);
      const fold = bar.locator("input[type=range]").first();
      const max = Number(await fold.evaluate((e) => e.max));
      const bb = await view.boundingBox();
      await p.mouse.move(bb.x + bb.width / 2, bb.y + bb.height * 0.6);
      for (let i = 0; i < (name === "tray" ? 7 : 3); i++) { await p.mouse.wheel(0, -240); await p.waitForTimeout(80); }
      for (const [i, s] of shots.entries()) {
        await range(fold, (s.f / 100) * max);
        await wrap.getByLabel("Light angle in degrees").fill(String(s.az));
        await range(wrap.getByRole("slider", { name: "Height" }), s.el);
        if (s.soft !== undefined) await range(wrap.getByRole("slider", { name: "Softness" }), s.soft);
        await p.waitForTimeout(500);
        await view.locator("canvas").evaluate((c) => c.toDataURL("image/png")).then((u) => fs.writeFileSync(`.playwright-mcp/zz-${tag}-${name}-${i}.png`, Buffer.from(u.split(",")[1], "base64")));
      }
    } catch (e) { console.log(name, "FAIL", String(e).slice(0, 400)); }
  };
  await Promise.all([
    one("tray", "custom-dimensions-dieline-chcbcd", [{ f: 100, az: -74, el: 25 }, { f: 100, az: -26, el: 50 }]),
    one("dbl", "custom-dimensions-tuck-end-boxes-double-tray-dieline-cbbbcb", [{ f: 100, az: -74, el: 25 }, { f: 70, az: -26, el: 50 }]),
  ]);
  const o = await ctx.request.post(O + "/api/auth/sign-out", { headers: { origin: O }, data: {} });
  console.log("logout", o.status());
  await b.close();
})();
