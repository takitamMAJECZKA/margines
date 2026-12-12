# Obsługa zewnętrznych usług

Limity dotyczą tras słownika, tłumaczenia, przykładów AI i wymowy. Nie trzeba
ustawiać dodatkowych zmiennych, aby uruchomić aplikację.

- `API_REQUESTS_PER_MINUTE` domyślnie wynosi 120. To łączny budżet żądań
  na proces w oknie 60 sekund. Wartość powinna być dodatnią liczbą całkowitą.
  Po wyczerpaniu budżetu odpowiedź HTTP 429 zawiera `Retry-After` w sekundach.
- Licznik w pamięci zeruje się przy restarcie i nie jest współdzielony
  między instancjami. Jedno żądanie może wymagać kilku wywołań dostawców.
  W publicznym wdrożeniu ustaw kontrolę dostępu na hostingu i osobne
  limity wydatków u dostawców.
- Trasy POST oczekują `application/json` do 16 KiB. Odczyt żądania ma limit
  10 sekund. Trasy nie przyjmują żądań przeglądarki oznaczonych jako pochodzące
  z innej witryny. Kontrola pochodzenia nie uwierzytelnia użytkownika.
- Odpowiedzi JSON od dostawców mają limit 2 MiB. Odczyt treści i pobranie
  nagłówków korzystają ze wspólnego terminu. Podaj docelowy adres dostawcy
  bez przekierowań. Do komunikacji poza lokalnym środowiskiem używaj HTTPS.
- `/api/tts` ogranicza odpowiedź audio do 1 MiB i zachowuje obsługę zakresów
  bajtowych. Tekst do odczytu jest w adresie zapytania. W logach dostępowych
  hostingu wyłącz zapisywanie parametrów tej trasy.
- Odpowiedzi API mają dyrektywę `no-store`. Lokalna pamięć wyników
  wyszukiwania jest odrębnym mechanizmem.

Testy z lokalnymi danymi uruchom poleceniem `npx tsx@4 --test tests/provider.test.ts`.
Nie wymagają kluczy ani wywołań dostawców. Dodatkowe wskazówki zawierają
[zalecenia OWASP dla REST](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html)
i [zalecenia dotyczące logowania](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html).
