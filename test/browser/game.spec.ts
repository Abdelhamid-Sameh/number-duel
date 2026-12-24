import { expect, test, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { ar } from "../../src/client/i18n/ar";
import { en, type Dictionary } from "../../src/client/i18n/en";

let text: Dictionary;
test.beforeEach(({ locale }) => {
  text = locale?.startsWith("ar") ? ar : en;
});

/** A blocked script, style, font or connection shows up as a console error. */
function watchForPolicyErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    const ours = !message.location().url.startsWith("https://challenges.cloudflare.com");
    if (ours && /Content.Security.Policy/i.test(message.text())) errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(String(error)));
  return errors;
}

/** Compares with the configured size: a phone zooms out to fit a page that is too wide, which hides the problem. */
async function sidewaysOverflow(page: Page): Promise<number> {
  const right = await page.evaluate(() =>
    Math.max(...[...document.querySelectorAll("body *")].map((e) => Math.ceil(e.getBoundingClientRect().right))),
  );
  const left = await page.evaluate(() =>
    Math.min(...[...document.querySelectorAll("body *:not(.visually-hidden)")].map((e) => Math.floor(e.getBoundingClientRect().left))),
  );
  return Math.max(right - page.viewportSize()!.width, -left);
}

async function write(page: Page, value: string, button: string): Promise<void> {
  await expect(page.getByRole("button", { name: button, exact: true })).toBeVisible();
  // Playwright inserts Arabic digits as text. A real Arabic keyboard sends key events, so send those.
  for (const key of value) await page.locator("body").dispatchEvent("keydown", { key, bubbles: true });
  await page.getByRole("button", { name: button, exact: true }).click();
}

/** Two separate browsers: one creates the room, the other opens the link. */
async function twoPlayers(browser: Browser, options: BrowserContextOptions) {
  const ann = await (await browser.newContext(options)).newPage();
  const bob = await (await browser.newContext(options)).newPage();
  const errors = [watchForPolicyErrors(ann), watchForPolicyErrors(bob)];

  await ann.goto("/create");
  await ann.getByLabel(text.nickname).fill("Ann");
  await ann.getByRole("button", { name: text.create, exact: true }).click({ timeout: 20_000 });
  await ann.waitForURL(/\/r\/[0-9A-Z]{8}$/);
  await bob.goto(ann.url());
  await bob.getByLabel(text.nickname).fill("Bob");
  await bob.getByRole("button", { name: text.join, exact: true }).click();
  await ann.getByRole("button", { name: text.pressReady }).click();
  await bob.getByRole("button", { name: text.pressReady }).click();
  await write(ann, "4071", text.lockSecret);
  await write(bob, "9385", text.lockSecret);
  await expect(ann.getByText(text.turn(1, 15))).toBeVisible();
  return { ann, bob, errors };
}

test("a full 1v1 with a refresh, a lost connection and a rematch", async ({ browser, contextOptions }, info) => {
  const { ann, bob, errors } = await twoPlayers(browser, contextOptions);

  // During a duel the builder and the Guess button are visible without scrolling.
  await expect(ann.getByRole("button", { name: text.guess, exact: true })).toBeInViewport({ ratio: 1 });
  await ann.screenshot({ path: info.outputPath("duel.png"), fullPage: true });

  await ann.getByRole("button", { name: text.markInLabel("3") }).click();
  await write(ann, "3985", text.guess);
  await ann.reload(); // in the middle of a turn
  await expect(ann.getByText(text.guessSent("3985", "Bob"))).toBeVisible();
  await expect(ann.getByRole("button", { name: text.markInLabel("3") })).toHaveAttribute("aria-pressed", "true");

  await write(bob, "1234", text.guess);
  await expect(ann.getByText(text.result(4, 2), { exact: true })).toBeVisible();
  await expect(ann.getByText(text.turn(2, 15))).toBeVisible();

  await bob.context().setOffline(true);
  await expect(bob.getByText(text.reconnecting)).toBeVisible();
  await bob.context().setOffline(false);
  await expect(bob.getByText(text.reconnecting)).toBeHidden({ timeout: 15_000 });

  await write(ann, "9385", text.guess);
  await write(bob, "5678", text.guess);
  await expect(ann.getByText(text.won)).toBeVisible();
  await expect(bob.getByText(text.lost)).toBeVisible();
  await expect(bob.getByText("9385").first()).toBeVisible();
  await ann.screenshot({ path: info.outputPath("result.png"), fullPage: true });

  await ann.getByRole("button", { name: text.rematch }).click();
  await bob.getByRole("button", { name: text.rematch }).click();
  await expect(bob.getByText(text.writeSecret("Ann"))).toBeVisible();

  await bob.getByRole("button", { name: text.leave, exact: true }).click();
  await bob.getByRole("dialog").getByRole("button", { name: text.leave, exact: true }).click();
  await expect(ann.getByText(text.wonLeft("Bob"))).toBeVisible();
  expect(errors.flat()).toEqual([]);
});

test("a 2v2 where one player leaves in round 1", async ({ browser, contextOptions }, info) => {
  test.setTimeout(90_000);
  const names = ["Ann", "Bob", "Cat", "Dan"]; // A, B, A, B
  const pages: Page[] = [];
  for (let i = 0; i < 4; i++) pages.push(await (await browser.newContext(contextOptions)).newPage());
  const [ann, bob, cat, dan] = pages as [Page, Page, Page, Page];
  const errors = pages.map(watchForPolicyErrors);

  await ann.goto("/create");
  await ann.getByLabel(text.modeTeams).check();
  await ann.getByLabel(text.nickname).fill("Ann");
  await ann.getByRole("button", { name: text.create, exact: true }).click({ timeout: 20_000 });
  await ann.waitForURL(/\/r\/[0-9A-Z]{8}$/);
  for (const [i, page] of pages.slice(1).entries()) {
    await page.goto(ann.url());
    await page.getByLabel(text.nickname).fill(names[i + 1]!);
    await page.getByRole("button", { name: text.join, exact: true }).click();
    await page.getByRole("button", { name: text.pressReady }).click();
  }
  await expect(ann.getByRole("button", { name: text.start })).toBeDisabled();
  await ann.getByRole("button", { name: text.pressReady }).click();
  await ann.screenshot({ path: info.outputPath("lobby.png"), fullPage: true });
  await ann.getByRole("button", { name: text.start }).click();

  // Round 1 is Ann-Bob and Cat-Dan.
  for (const page of pages) await write(page, "0123", text.lockSecret);
  await write(ann, "0123", text.guess);
  await write(bob, "4567", text.guess);
  await expect(ann.getByText(text.waitingForDuels)).toBeVisible();

  // Ann is done and may watch her teammate Cat.
  await write(cat, "0132", text.guess);
  await write(dan, "4567", text.guess);
  await ann.getByRole("button", { name: text.watchDuel("Cat", "Dan") }).click();
  await expect(ann.getByText("0132")).toBeVisible();
  await ann.screenshot({ path: info.outputPath("watching.png"), fullPage: true });

  await dan.getByRole("button", { name: text.leave, exact: true }).click();
  await dan.getByRole("dialog").getByRole("button", { name: text.leave, exact: true }).click();
  await expect(cat.getByText(text.nextRoundIn)).toBeVisible();

  // Round 2 is Ann-Dan, already lost by Dan, and Cat-Bob.
  await expect(cat.getByText(text.writeSecret("Bob"))).toBeVisible({ timeout: 20_000 });
  await write(cat, "0123", text.lockSecret);
  await write(bob, "0123", text.lockSecret);
  await write(cat, "4567", text.guess);
  await write(bob, "0123", text.guess);
  await expect(ann.getByText(text.teamWon(text.teamA))).toBeVisible();
  await expect(ann.getByText(text.yourTeamWon)).toBeVisible();
  await expect(bob.getByText(text.yourTeamLost)).toBeVisible();
  await ann.waitForTimeout(400); // let the animations finish
  await ann.screenshot({ path: info.outputPath("team-result.png"), fullPage: true });
  for (const page of [ann, bob, cat]) expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
  expect(errors.flat()).toEqual([]);
});

test("solo works offline after the first visit", async ({ page, context }, info) => {
  const requests: string[] = [];
  const errors = watchForPolicyErrors(page);
  await page.goto("/");
  await page.screenshot({ path: info.outputPath("home.png"), fullPage: true });
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  page.on("request", (request) => {
    if (request.url().includes("/api/")) requests.push(request.url());
  });
  await page.goto("/solo");
  await expect(page.locator("html")).toHaveAttribute("dir", text === ar ? "rtl" : "ltr");
  await write(page, text === ar ? "٠١٢٣" : "0123", text.startGame);
  await write(page, "4567", text.guess);
  await expect(page.getByRole("listitem")).toHaveCount(2, { timeout: 5000 }); // our guess and the computer's
  await page.screenshot({ path: info.outputPath("solo.png"), fullPage: true });
  expect(await page.evaluate(() => document.fonts.check("700 20px Kalam"))).toBe(true);
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});

test("nothing scrolls sideways at 320 px, and touch targets are at least 44 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  for (const path of ["/", "/create", "/solo"]) {
    await page.goto(path);
    await expect(page.getByRole("main")).toBeVisible();
    if (path === "/solo") {
      await write(page, "0123", text.startGame);
      await expect(page.getByRole("button", { name: text.guess, exact: true })).toBeInViewport({ ratio: 1 });
    }
    expect(await sidewaysOverflow(page), path).toBeLessThanOrEqual(0);
    for (const button of await page.getByRole("button").all()) {
      const box = await button.boundingBox();
      expect(Math.round(box!.height), `${path} ${await button.innerText()}`).toBeGreaterThanOrEqual(44);
    }
  }
});
