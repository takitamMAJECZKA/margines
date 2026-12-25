import { expect, test } from "@playwright/test";

test("look up and save a word, then add a reading note without a provider", async ({ page }) => {
  const lookups: string[] = [];
  await page.route(/\/api\/(enrich|article|examples)$/, async (route) => {
    const endpoint = new URL(route.request().url()).pathname;
    lookups.push(endpoint);
    if (endpoint === "/api/article") {
      await route.fulfill({ json: { word: "murmur", applied: false } });
    } else if (endpoint === "/api/examples") {
      await route.fulfill({ json: { examples: [], examplesError: null } });
    } else {
      expect(route.request().postDataJSON()).toMatchObject({ word: "szmer" });
      await route.fulfill({
        json: {
          word: "szmer",
          translation: { text: "murmur", provider: "deepl", error: null },
          examples: [],
          examplesError: null,
          fetchedAt: 123,
          aiAvailable: false,
        },
      });
    }
  });

  await page.goto("/");
  await page.getByRole("button", { name: /Angielski/ }).click();
  await page.getByRole("button", { name: "Utwórz słownik", exact: true }).click();
  const lookup = page.getByRole("region", { name: "Przetłumacz słowo" });
  await lookup.getByLabel("Język wpisywania").selectOption("pl");
  await lookup.getByLabel("Słowo lub wyrażenie").fill("szmer");
  await lookup.getByRole("button", { name: "Sprawdź" }).click();
  await expect(page.getByRole("dialog")).toContainText("murmur");
  await page.getByRole("button", { name: "Zapisz słowo" }).click();
  await expect(page.getByRole("heading", { name: "murmur" })).toBeVisible();
  await expect(lookup.getByLabel("Słowo lub wyrażenie")).toHaveValue("");
  await expect(lookup.getByLabel("Język wpisywania")).toHaveValue("pl");
  expect(lookups.filter((endpoint) => endpoint === "/api/enrich")).toHaveLength(1);

  await page.unrouteAll({ behavior: "wait" });
  await page.route("**/api/**", (route) => {
    lookups.push(route.request().url());
    return route.abort();
  });
  const previousLookups = lookups.length;
  await lookup.getByRole("button", { name: "Dodaj słowo ręcznie" }).click();
  const manual = page.getByRole("dialog", { name: "Dodaj słowo ręcznie" });
  await manual.getByLabel("Słowo lub wyrażenie").fill("brook");
  await manual.getByLabel(/Tłumaczenie na/).fill("strumień");
  await manual.getByRole("button", { name: "Dodaj fragment książki" }).click();
  await manual.getByLabel("Tytuł książki").fill("My notebook");
  await manual.getByLabel("Cytat").fill("A brook ran past the house.");
  await manual.getByRole("button", { name: "Zapisz słowo" }).click();
  const words = page.getByRole("list", { name: "Zapisane słowa" });
  await expect(words.getByRole("heading", { name: "brook" })).toBeVisible();
  expect(lookups).toHaveLength(previousLookups);

  await page.getByLabel("Kolejność słów").selectOption("alphabetical");
  await expect(words.getByRole("heading")).toHaveText(["brook", "murmur"]);
  await page.getByLabel("Filtr słów").selectOption("context");
  await expect(words.getByRole("heading")).toHaveText(["brook"]);
  await expect(words.getByText("„A brook ran past the house.”")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
