import { test, expect } from "@playwright/test";

test("save, review, undo, download and restore offline in a fresh browser", async ({
  page,
  browser,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", (route) =>
    route.fulfill({
      json: {
        word: "dog",
        translation: { text: "pies", provider: "deepl", error: null },
        examples: [],
        examplesError: null,
        fetchedAt: 123,
        aiAvailable: false,
      },
    }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: /Angielski/ }).click();
  await page.getByRole("button", { name: "Utwórz słownik", exact: true }).click();
  await page.getByRole("button", { name: "Dodaj pierwsze słowo" }).click();
  await page.locator("#new-word").fill("dog");
  await page.getByRole("button", { name: "Sprawdź słowo" }).click();
  await page.getByRole("button", { name: "Dodaj fragment książki" }).click();
  await page.getByLabel("Tytuł książki").fill("My notebook");
  await page.getByLabel("Strona lub rozdział").fill("s. 25");
  await page.getByLabel("Cytat").fill("A dog barked.");
  await page.getByRole("button", { name: "Zapisz słowo" }).click();
  await page.getByRole("link", { name: "Ćwicz słowa z książki My notebook" }).click();
  await expect(page.getByRole("main").getByText("My notebook", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Zakres nauki" })).toHaveValue(/^book:/);
  expect(page.url()).not.toContain("notebook");
  await page.getByRole("link", { name: "Słownik", exact: true }).click();
  await page.getByRole("link", { name: /Codzienna powtórka/ }).click();
  await page.getByRole("button", { name: "Rozpocznij codzienną powtórkę" }).click();
  await page.getByRole("button", { name: "Pokaż słowo" }).click();
  await page.getByRole("button", { name: /^Znam/ }).click();
  await expect(page.getByText("Sesja ukończona")).toBeVisible();
  await page.getByRole("button", { name: "Cofnij ostatnią fiszkę" }).click();
  await page.getByRole("button", { name: /^Nie znam/ }).click();
  await expect(page.getByText("Sesja ukończona")).toBeVisible();
  await page.getByRole("link", { name: "Słownik", exact: true }).click();
  await page.getByRole("link", { name: "Statystyki" }).click();
  await expect(page.getByText("Błędne · 1")).toBeVisible();
  await expect(page.getByText("Poprawne · 0")).toBeVisible();
  await page.getByRole("button", { name: "30 dni" }).click();
  await expect(page.getByRole("link", { name: "Ćwicz" })).toBeVisible();
  await page.getByRole("link", { name: "Ustawienia" }).click();
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: "Pobierz kopię" }).click();
  const phrase = "test konik łódź cztery doliny";
  await page.getByRole("button", { name: "Utwórz klucz odzyskiwania" }).click();
  const recovery = await page.getByLabel("Nowy klucz odzyskiwania").inputValue();
  await page.getByLabel(/Klucz jest zapisany/).check();
  await page.getByLabel("Fraza szyfrująca").fill(phrase);
  await page.getByLabel("Powtórz frazę").fill(phrase);
  await page.getByRole("button", { name: "Zaszyfruj i pobierz" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  const file = await (await downloaded).path();
  const fresh = await browser.newContext({ viewport: { width: 360, height: 800 } });
  try {
    const restored = await fresh.newPage();
    restored.on("pageerror", (error) => errors.push(error.message));
    await restored.goto("/");
    await restored.getByRole("link", { name: /Mam kopię/ }).click();
    await restored.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await fresh.setOffline(true);
    await restored.reload();
    const input = restored.locator('input[type="file"]');
    await input.setInputFiles({
      name: "broken.json",
      mimeType: "application/json",
      buffer: Buffer.from("{"),
    });
    await expect(restored.getByText(/Nie można odczytać/)).toBeVisible();
    const decrypt = async (value: string) => {
      await restored.getByLabel("Fraza szyfrująca").fill(value);
      await restored.getByRole("button", { name: "Odszyfruj" }).click();
    };
    await input.setInputFiles(file);
    await decrypt("To jest inna błędna fraza");
    await expect(restored.getByText(/Błędna fraza/)).toBeVisible();
    await decrypt(phrase);
    await restored.getByRole("button", { name: "Anuluj" }).click();
    await input.setInputFiles(file);
    await restored.getByRole("button", { name: "Użyj klucza odzyskiwania" }).click();
    await restored.getByLabel("Klucz odzyskiwania", { exact: true }).fill(recovery);
    await restored.getByRole("button", { name: "Odszyfruj" }).click();
    await restored.getByRole("button", { name: "Zastąp dane" }).click();
    await expect(restored.getByText(/Przywrócono 1 słowo/)).toBeVisible();
    await restored.goto("/stats");
    await expect(restored.getByText("Błędne · 1")).toBeVisible();
    await restored.goto("/");
    await expect(restored.getByRole("heading", { name: "dog" })).toBeVisible();
    await expect(restored.getByText("„A dog barked.”")).toBeVisible();
    await expect(restored.getByText("Wszystko powtórzone")).toBeVisible();
    await restored.goto("/study");
    const format = restored.getByLabel("Sposób nauki");
    await format.selectOption("writing");
    await restored.getByRole("button", { name: "Rozpocznij sesję" }).click();
    await restored.getByLabel(/Odpowiedź po/).fill("cat");
    await restored.getByRole("button", { name: "Sprawdź" }).click();
    await expect(restored.getByText("Poprawna odpowiedź")).toBeVisible();
    await restored.getByRole("button", { name: "Podsumowanie" }).click();
    await restored.getByRole("button", { name: "Powtórz 1 słowo" }).click();
    await restored.getByLabel(/Odpowiedź po/).fill("DOG");
    await restored.getByRole("button", { name: "Sprawdź" }).click();
    await expect(restored.getByText("Dobrze!")).toBeVisible();
    await restored.getByRole("button", { name: "Zmień tryb nauki" }).click();
    await format.selectOption("listening");
    await restored.getByRole("button", { name: "Rozpocznij sesję" }).click();
    await expect(restored.getByRole("button", { name: "Posłuchaj" })).toBeVisible();
    await restored.getByRole("button", { name: "Pokaż znaczenie" }).click();
    await expect(restored.getByText("pies", { exact: true })).toBeVisible();
    await restored.getByLabel(/Odpowiedź po/).fill("dog");
    await restored.getByRole("button", { name: "Sprawdź" }).click();
    await expect(restored.getByText("Dobrze!")).toBeVisible();
    expect(
      await restored.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    ).toBeTruthy();
    expect(errors).toEqual([]);
  } finally {
    await fresh.close();
  }
});
