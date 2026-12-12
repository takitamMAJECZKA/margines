import { test, expect, type Page } from "@playwright/test";

const pass = "świt papier słownik zimowy 2026";
async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Adres e-mail").fill("reader@example.test");
  await page.getByRole("button", { name: "Wyślij kod" }).click();
  await page.getByLabel("Kod z e-maila").fill("12345678");
  await page.getByRole("button", { name: "Potwierdź kod" }).click();
  await expect(page.getByLabel("Fraza szyfrująca")).toBeEnabled();
  await expect(page.getByText("reader@example.test", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.cookie)).not.toContain("margines-dev");
  const cookies = await page.context().cookies();
  expect(
    cookies.find((c) => c.name.startsWith("margines-dev") && !c.name.endsWith("verifier")),
  ).toMatchObject({ httpOnly: true, sameSite: "Strict" });
}

async function unlock(page: Page, phrase = pass) {
  await page.getByLabel("Fraza szyfrująca").fill(phrase);
  await page.getByRole("button", { name: "Odblokuj", exact: true }).click();
}

test("OTP, opt-in guest copy, two devices, offline edits, logout and guest isolation", async ({
  page,
  browser,
}) => {
  test.setTimeout(80000);
  const apiBodies: string[] = [];
  const errors: string[] = [];
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    let second = await other.newPage();
    for (const device of [page, second]) {
      device.on("pageerror", (error) => errors.push(error.message));
      device.on("request", (request) => {
        if (request.url().includes("/api/account")) apiBodies.push(request.postData() ?? "");
      });
    }
    await page.goto("/");
    await page.getByRole("button", { name: /Angielski/ }).click();
    await page.getByRole("button", { name: "Utwórz słownik", exact: true }).click();
    await expect(page.getByRole("button", { name: "Nowy zestaw" })).toBeVisible();
    await login(page);
    const copy = page.getByLabel(/Skopiuj moje lokalne/);
    await expect(copy).not.toBeChecked();
    await copy.check();
    await page.getByRole("button", { name: "Utwórz klucz odzyskiwania" }).click();
    const recovery = await page.getByLabel("Nowy klucz odzyskiwania").inputValue();
    expect(recovery).toMatch(/^MGR2-/);
    await page.getByLabel(/Klucz jest zapisany/).check();
    await page.getByLabel("Fraza szyfrująca").fill(pass);
    await page.getByLabel("Powtórz frazę").fill(pass);
    await page.getByRole("button", { name: "Utwórz zaszyfrowany słownik" }).click();
    await expect(page.getByRole("button", { name: "Nowy zestaw" })).toBeVisible();
    await login(second);
    await unlock(second, pass + "x");
    await expect(second.getByText(/Błędna fraza/)).toBeVisible();
    await second.getByRole("button", { name: "Użyj klucza odzyskiwania" }).click();
    await second.getByLabel("Klucz odzyskiwania", { exact: true }).fill(recovery);
    await second.getByRole("button", { name: "Odblokuj", exact: true }).click();
    await expect(second.getByRole("button", { name: "Nowy zestaw" })).toBeVisible();
    await second.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await other.setOffline(true);
    await second.reload();
    await expect(second.getByText("Dostęp offline")).toBeVisible();
    await unlock(second);
    await second.getByRole("button", { name: "Nowy zestaw" }).click();
    await second.getByLabel("Nazwa zestawu").fill("Czerwone maki");
    await second.getByRole("button", { name: "Utwórz zestaw" }).click();
    await expect(second.getByRole("button", { name: /Czerwone maki/ }).first()).toBeVisible();
    // Close the active tab without a logout/lock handler. Inspect the on-disk
    // stores from a new, offline tab before submitting any secret.
    await second.close({ runBeforeUnload: false });
    second = await other.newPage();
    second.on("pageerror", (error) => errors.push(error.message));
    second.on("request", (request) => {
      if (request.url().includes("/api/account")) apiBodies.push(request.postData() ?? "");
    });
    await second.goto("/settings");
    const storage = await second.evaluate(async () => {
      const name = "margines-account:" + localStorage.getItem("margines:active-owner");
      const connection = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const records = await Promise.all(
          [...connection.objectStoreNames].map(async (name) => {
            return new Promise<unknown[]>((resolve, reject) => {
              const query = connection.transaction(name).objectStore(name).getAll();
              query.onsuccess = () => resolve(query.result);
              query.onerror = () => reject(query.error);
            });
          }),
        );
        return {
          serialized: JSON.stringify(records),
          sealed: records
            .flat()
            .filter(
              (row) =>
                !!row &&
                typeof row === "object" &&
                "ciphertext" in row &&
                row.ciphertext instanceof Uint8Array,
            ).length,
        };
      } finally {
        connection.close();
      }
    });
    expect(storage.serialized).not.toContain("Czerwone maki");
    expect(storage.serialized).not.toContain("Angielski");
    expect(storage.sealed).toBeGreaterThanOrEqual(2);
    await unlock(second);
    await second.getByRole("button", { name: "Zablokuj", exact: true }).click();
    await expect(second.getByText("Dostęp offline")).toBeVisible();
    await unlock(second);
    const sent = second.waitForRequest(
      (r) => r.url().includes("/api/account") && r.postDataJSON().action === "write",
    );
    await other.setOffline(false);
    await sent;
    await expect(second.getByRole("button", { name: "Synchronizuj teraz" })).toBeVisible();
    await expect(second.getByText(/Zsynchronizowano/)).toBeVisible();
    await page.getByRole("link", { name: "Ustawienia" }).click();
    await page.getByRole("button", { name: "Synchronizuj teraz" }).click();
    await expect(page.getByText(/Zsynchronizowano/)).toBeVisible();
    await page.getByRole("link", { name: "Wróć do słownika" }).click();
    await expect(page.getByRole("button", { name: /Czerwone maki/ }).first()).toBeVisible();
    await page.getByRole("link", { name: "Ustawienia" }).click();
    await page.getByRole("button", { name: "Wyloguj" }).click();
    await expect(page.getByRole("button", { name: "Nowy zestaw" })).toBeVisible();
    await expect(page.getByText(/Czerwone maki/)).toHaveCount(0);
    expect(
      (await page.context().cookies()).filter((c) => c.name.startsWith("margines-dev")),
    ).toHaveLength(0);
    for (const secret of [pass, recovery, "Czerwone maki", "dictionaries"])
      expect(apiBodies.join("")).not.toContain(secret);
    expect(errors).toEqual([]);
  } finally {
    await other.close();
  }
});
