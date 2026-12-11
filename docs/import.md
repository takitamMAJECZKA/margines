# Import słów

W widoku całego słownika otwórz menu **Zarządzaj słownikiem → Importuj słowa**.
Wklej dwie kolumny z arkusza albo wybierz plik CSV lub TSV w kodowaniu UTF-8.
Możesz też użyć tekstowego eksportu z programu do fiszek. Pliki `.apkg` nie są
obsługiwane. Import działa na urządzeniu, bez zapytań do tłumacza.

## Format

Jeden wiersz opisuje jedno słowo. Wpisz kolejno hasło i znaczenie po polsku.
Możesz dodać przykład, a po nim jego tłumaczenie. Użyj przecinka, średnika
albo tabulatora jako separatora. Jeśli pole zawiera separator, zamknij je
w cudzysłowie. Cudzysłów wewnątrz pola zapisz podwójnie.

```csv
word,meaning,example,translation
dog,"pies, psiak",The dog ran home.,Pies pobiegł do domu.
cat,kot
```

W tym przykładzie zaznacz **Pomiń wiersz nagłówka**. Jeśli automatyczny
wybór separatora jest błędny, wybierz go z listy. Limit wynosi 500 wierszy
danych i 1 MB na jeden import. Pola wielowierszowe nie są obsługiwane.

## Podgląd i zapis

Opcjonalnie wybierz istniejący zestaw. Naciśnij **Sprawdź listę** i przejrzyj
nowe słowa. Popraw wskazane błędy przed zapisem. Jeśli słowo już istnieje,
import pomija je wraz z tłumaczeniem i pozostawia dotychczasowe oceny
oraz zestawy bez zmian. Przy powtórzeniu w pliku liczy się pierwszy wpis.

**Zapisz nowe słowa** dodaje słowa i przypisania w jednej transakcji.
Jeśli zapis się nie uda, import nie pozostawi częściowo dodanej listy.

## Testy

Testy podglądu uruchom poleceniem `npx tsx@4 --test tests/import.test.ts`.
Po dołączeniu konfiguracji Playwright z [PR #4](https://github.com/takitamMAJECZKA/margines/pull/4)
wykonaj `npm run build` i `npm run test:e2e -- e2e/import.spec.mjs`.
Scenariusz sprawdza błędy wierszy, import pliku do zestawu, pomijanie duplikatów
i brak zapytań do usług zewnętrznych przez API aplikacji.
