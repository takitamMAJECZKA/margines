# Baza lokalna Marginesu

Każdy profil przeglądarki i adres witryny ma własną bazę IndexedDB
`margines` dla gościa. Odblokowane konto używa odrębnej bazy o nazwie
`margines-account:<host>/<uuid>`. Schemat i migracje są w [src/db/index.ts](../src/db/index.ts),
a typy rekordów w [src/db/types.ts](../src/db/types.ts).

| Tabela | Zawartość i powiązania |
| --- | --- |
| `dictionaries` | Język źródłowy, polski jako język docelowy, tryb ojczysty, nazwa, kolor i kolejność zakładek. |
| `words` | Hasło, klucz wyszukiwania, znaczenie, przykład, jego źródło, forma odpowiedzi do luki, opcjonalne fragmenty i postęp. |
| `sets` | Nazwane zestawy w obrębie jednego słownika. |
| `setWords` | Relacja wiele do wielu z kluczem `setId:wordId`. Słowo i zestaw muszą należeć do jednego słownika. |
| `reviews` | Jedno zdarzenie na odpowiedź. Identyfikator, słowo, słownik, czas w ms, tryb i wynik. Indeksy po słowie, słowniku i czasie. |
| `lookups` | Lokalna pamięć wyszukiwań ważna 24 godziny. Na koncie także identyfikatory wyszukiwań są chronione przez HMAC. |
| `meta` | Stan pierwszego uruchomienia, pomocnicze znaczniki i zaszyfrowany punkt odniesienia synchronizacji konta. |

Słowo ma najwyżej 50 fragmentów `passages`. Każdy zawiera tytuł, lokalizację,
cytat i znaczenie w kontekście. Lista lektur powstaje z tytułów w bieżącym
słowniku. Lektury, ostatnie 30 słów i trudne słowa są widokami. Nie tworzą
dodatkowych wpisów w `sets`.

## Ochrona magazynu konta

[Warstwa DBCore](../src/db/account-records.ts) szyfruje treść rekordów przed
przekazaniem ich do IndexedDB, również podczas aktualizacji, importu i zapisu
masowego. Odczyt uwierzytelnia rekord przed jego użyciem. Identyfikatory
rekordów i część danych indeksowych pozostają dostępne do wyszukiwania.
Wewnętrzne wpisy `meta` zawierają zaszyfrowane dokumenty, numery wersji,
znaczniki i identyfikatory. Nie umieszczaj tam tekstu użytkownika.

Przy pierwszym odblokowaniu starszej bazy konta aplikacja pobiera także
lokalne, jeszcze niewysłane zmiany i przepisuje je w jednej transakcji.
Po błędzie poprzednie rekordy pozostają w bazie. Baza gościa nie podlega tej migracji.

## Zapis i cofanie

W [words.ts](../src/db/words.ts) kontrola duplikatów i zapis odbywają się
w tej samej transakcji. Indeks `[dictionaryId+normalizedWord]` służy do
wyszukiwania. Klucz porównania zachowuje znaki diakrytyczne, normalizuje
wielkość liter, odstępy, apostrofy i postać Unicode.

Odpowiedź zapisuje zdarzenie oraz zmienia `reviewCount`, `lastReviewedAt`,
`lastReviewKnown` i `lastReviewId` razem. Tylko `daily` zmienia `knowledgeScore`
i `lastDailyReviewAt`. Termin wylicza [learning.ts](../src/lib/learning.ts).
Cofnięcie usuwa ostatnie zdarzenie i odtwarza stan, o ile inna sesja
nie zapisała nowszej odpowiedzi. Usunięcie słowa kasuje jego powiązania
i zdarzenia. Cofnięcie gestu przywraca je razem. Usunięcie zestawu
pozostawia słowa. Usunięcie słownika obejmuje jego słowa, zestawy i historię.

## Migracje

- v1 wprowadza słowniki, słowa i metadane.
- v2 dodaje pamięć wyszukiwań, indeksy złożone, normalizację i liczniki.
- v3 dodaje zestawy oraz tabelę przypisań.
- v4 zapisuje kolejność słowników w `sortOrder`.
- v5 dodaje `knowledgeScore` i historyczny znacznik wyświetlenia `lastAppearedAt`.
- v6 wprowadza tabelę zdarzeń i odrębny termin dla powtórek dziennych.
  Starsze dane nie rozróżniały trybów. Dla słów z gwiazdkami migracja
  używa daty ostatniej odpowiedzi jako przybliżenia. Słowa bez gwiazdek są
  od razu dostępne. Nie tworzymy wstecznych wpisów w `reviews`.

## Format kopii

[backup.ts](../src/db/backup.ts) zapisuje wersjonowany dokument JSON
z polami `format`, `version`, `exportedAt`, `dictionaries`, `words`, `sets`,
`setWords`, `reviews`, `preferences` i `selectedDictionaryId`. Format pliku ma
własną numerację. Eksport czyta tabele w jednej transakcji. Przed pobraniem
[encrypted-backup.ts](../src/db/encrypted-backup.ts) szyfruje dokument w formacie
[opisanym w przewodniku](cloud.md). Odczyt starych plików JSON nadal działa.

Przy imporcie najpierw sprawdzamy rozmiar, format, schemat, unikalność i
powiązania między rekordami. Klucze wyszukiwania powstają ponownie z haseł.
Po potwierdzeniu jedna transakcja zastępuje tabele IndexedDB, czyści cache
i oznacza zakończenie pierwszego uruchomienia. Błąd zapisu wycofuje całą
transakcję. Preferencje i wybór słownika są ustawiane w localStorage dopiero
po powodzeniu operacji. Ta część zależy od dostępności localStorage. Przywracanie pliku zachowuje
punkt odniesienia konta, aby kolejna synchronizacja mogła wykryć konflikt.

Przed zmianą schematu dodaj test przejścia ze starszej wersji. Przed zmianą
formatu kopii sprawdź zgodność z poprzednimi plikami oraz test błędu
w trakcie zapisu. Testy można uruchomić przez `npm test`.
