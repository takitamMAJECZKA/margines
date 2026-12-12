import { test, expect } from "@playwright/test";

test("bulk import validates first and skips duplicates without modifying existing words", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const requests = [];
  page.on("request", (req) => {
    if (req.url().includes("/api/")) requests.push(req.url());
  });
  await page.goto("/");
  await page.getByRole("button", { name: /Angielski/ }).click();
  await page.getByRole("button", { name: "Utwórz słownik", exact: true }).click();
  await page.getByRole("button", { name: "Nowy zestaw" }).click();
  await page.getByLabel("Nazwa zestawu").fill("Ptaki");
  await page.getByRole("button", { name: "Utwórz zestaw" }).click();
  await page.getByRole("button", { name: "Wszystkie zestawy" }).click();
  const openImport = async () => {
    await page.getByRole("button", { name: "Zarządzaj słownikiem" }).click();
    await page.getByRole("menuitem", { name: "Importuj słowa" }).click();
  };
  await openImport();
  await page.getByLabel("Lub wklej listę").fill("bird;ptak\ncat");
  await page.getByRole("button", { name: "Sprawdź listę" }).click();
  await expect(page.getByText(/Wiersz 2/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Zapisz nowe słowa" })).toBeDisabled();
  await page.getByRole("button", { name: "Wróć do listy" }).click();
  await page.getByLabel(/Plik CSV/).setInputFiles({
    name: "test.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "word,meaning,example\nbird,ptak,A bird sang.\nBIRD,ptaszek\nrobin,rudzik\nswan,łabędź\neagle,orzeł",
    ),
  });
  await page.getByLabel("Pomiń wiersz nagłówka").check();
  await page.getByLabel("Zestaw dla nowych słów").selectOption({ label: "Ptaki" });
  await page.getByRole("button", { name: "Sprawdź listę" }).click();
  await expect(page.getByText(/Nowe słowa · 4.*Duplikaty · 1/)).toBeVisible();
  await page.getByRole("button", { name: "Zapisz nowe słowa" }).click();
  await expect(page.getByRole("heading", { name: "bird" })).toBeVisible();
  await openImport();
  await page.getByLabel("Lub wklej listę").fill("BIRD\tptaszek");
  await page.getByRole("button", { name: "Sprawdź listę" }).click();
  await expect(page.getByRole("button", { name: "Zapisz nowe słowa" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Ptaki.*4/ }).click();
  await expect(
    page.getByRole("list", { name: "Zapisane słowa" }).getByRole("listitem"),
  ).toHaveCount(4);
  await expect(page.getByText("ptak", { exact: true })).toBeVisible();
  expect(requests).toEqual([]);
  expect(errors).toEqual([]);
});
