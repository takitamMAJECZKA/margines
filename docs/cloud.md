# Konta, synchronizacja i szyfrowane kopie Marginesu

Konta są opcjonalne. Rejestracja i logowanie używają adresu e-mail i hasła;
nowe konta wymagają potwierdzenia adresu linkiem Supabase Auth. Zapomniane lub
wcześniej bezhasłowe konto można odzyskać linkiem do ustawienia hasła. Aplikacja używa osobnej frazy
do szyfrowania na urządzeniu. Operator poczty i administrator bazy nie mają
mechanizmu odzyskiwania tej frazy. Przy konfiguracji możesz wygenerować
oddzielny klucz odzyskiwania. Zachowaj też niezależną kopię plikową.

## Przygotowanie bazy

Wybierz osobny projekt dla Marginesu. Pierwsza historyczna migracja zakłada
własne tabele `public.profiles` i `public.words` oraz wyzwalacze w `auth.users`.
Nie uruchamiaj jej w projekcie innej aplikacji. Jeśli istnieje już wdrożenie
Marginesu, przygotuj kopię bazy i odtwórz ją najpierw w środowisku testowym.

Zastosuj [pliki SQL](../supabase/migrations) według rosnących numerów.
Na istniejącej bazie porównaj historię i zastosuj tylko brakujące migracje.

1. `202611170001` tworzy pierwotne tabele użytkowników i słowników.
2. `202611180001` dodaje informacje o pierwszym uruchomieniu i przenoszeniu danych.
3. [`20261211224827`](../supabase/migrations/20261211224827_encrypted_vaults.sql)
   wyłącza dawne wyzwalacze kopiujące adresy e-mail i kończy zapis jawnych
   słowników. Tworzy prywatną tabelę, reguły RLS i dwie funkcje RPC.
4. [`20261211231913`](../supabase/migrations/20261211231913_recovery_envelopes.sql)
   dopuszcza nagłówek v2 z odzyskiwaniem. Starsze konta zachowują dane.
   Funkcja zapisu odrzuca obniżenie formatu v2 do v1. Wdróż migrację przed
   aktualizacją klienta.

Poniższe polecenia dotyczą lokalnego stosu z Dockerem. CLI w wersji 3 domyślnie
wybiera lokalną bazę. [Opis zmiany w CLI](https://supabase.com/changelog/supabase-cli-v3)
wyjaśnia wybór środowiska. Uruchom polecenia w katalogu głównym repozytorium.

```sh
npx supabase@3.6.0 start
npx supabase@3.6.0 migration list
npx supabase@3.6.0 db push --dry-run
npx supabase@3.6.0 db push
npx supabase@3.6.0 issues
npx supabase@3.6.0 status
```

Na nowym stosie `start` może już zastosować pliki. Przed `db push` sprawdź wynik
próby. Nie udostępniaj pełnego wyniku `status`, który zawiera również sekrety.
Dla projektu hostowanego właściciel może użyć swojej procedury migracji lub
dodać do `migration list`, `db push --dry-run` i `db push` parametr
`--remote=IDENTYFIKATOR_PROJEKTU` po uwierzytelnieniu w CLI. Sprawdź cel
i zakres zmian przed zatwierdzeniem. Aplikacja nie stosuje migracji przy starcie.

## Konfiguracja Auth i serwera

1. W Auth włącz rejestrację e-mailem i potwierdzanie adresu. Wyłącz anonimowe
   logowanie. Ustaw Site URL na origin aplikacji oraz dodaj ten adres do
   dozwolonych przekierowań. Aplikacja przekazuje origin żądania do Supabase.
2. Bez własnego SMTP Supabase wysyła domyślny link potwierdzający. Aplikacja
   wymienia go na sesję, kończy sesję rejestracji i prosi użytkownika o
   zalogowanie hasłem. Otwórz go w tej samej przeglądarce, w której rozpoczęto
   rejestrację. Domyślna poczta działa tylko dla adresów zespołu
   projektu i ma limit 2 wiadomości na godzinę. Pozostałe adresy otrzymają
   czytelny błąd w aplikacji.
3. Przy własnym SMTP pozostaw w szablonach **Confirm signup**, **Magic link**
   i **Reset password** link Supabase (`{{ .ConfirmationURL }}`). Logowanie
   odbywa się hasłem; link służy wyłącznie do potwierdzenia adresu lub zmiany
   hasła, a formularz nie pokazuje pola na kod.
4. Na produkcji skonfiguruj dostawcę SMTP, limity Auth i ogranicz na hostingu
   ruch do `/api/account`. Aplikacja ma wspólny dla procesu limit 60 prób
   operacji uwierzytelniania na minutę. Przy wielu instancjach potrzebna
   jest wspólna kontrola ruchu. Nie rejestruj treści żądań, odpowiedzi ani ciasteczek.
5. W Data API udostępnij schemat `public`. Pozostaw `private` poza listą
   udostępnionych schematów. W starszym wdrożeniu wycofaj funkcję Edge
   `username-login`. Usunięcie pliku z repozytorium nie usuwa zdalnej funkcji.
6. Ustaw trzy zmienne serwera z [.env.example](../.env.example). Lokalnie
   wstaw wartości API URL i Publishable key z `status` do `.env.local`.
   Używaj wyłącznie klucza `sb_publishable_…`. Aplikacja odrzuca klucz
   administracyjny i stare klucze JWT. Uruchom ponownie proces aplikacji.

```dotenv
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_PUBLISHABLE_KEY=sb_publishable_ZASTAP_WLASNYM_KLUCZEM
MARGINES_APP_ORIGIN=http://localhost:3000
```

Na produkcji oba adresy wymagają HTTPS. `MARGINES_APP_ORIGIN` oznacza dokładny
adres widoczny w przeglądarce, razem z portem, jeśli jest niestandardowy.
Gdy zmienna jest pusta, serwer używa pochodzenia adresu żądania.
Bez konfiguracji kont można używać lokalnej bazy i szyfrowanych kopii.

## Model dostępu

[Trasa konta](../src/app/api/account/route.ts) przyjmuje wyłącznie żądania POST
z tego samego źródła, ze specjalnym nagłówkiem i danymi JSON. Odpowiedzi
mają ustawienie `no-store`. Tokeny pozostają w ciasteczkach HttpOnly,
SameSite Strict, na HTTPS także Secure z prefiksem `__Host-`. Sesja jest
odświeżana w tej trasie. Przed dostępem do danych serwer sprawdza użytkownika
w Auth i porównuje jego identyfikator z właścicielem aktywnej bazy.
Nie umieszczaj aplikacji współdzielącej ten sam origin z niezaufanym kodem.

Baza przypisuje identyfikator właściciela na podstawie `auth.uid()`.
Obie funkcje używają `SECURITY INVOKER`, pustego `search_path` i praw roli
`authenticated`. Polityka [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)
wymaga zgodności właściciela i konta z adresem e-mail. Konto anonimowe nie
może odczytać ani zapisać danych. Skasowanie użytkownika w Auth usuwa jego
rekord przez klucz obcy. Wylogowanie dotyczy bieżącej sesji. Przed usunięciem
konta unieważnij sesje w Auth i uwzględnij czas ważności wydanych tokenów.

## Pierwsze uruchomienie i stare dane

Dla nowego konta można utworzyć pusty słownik albo zaznaczyć kopiowanie
bieżącej kolekcji gościa. Użytkownik zachowuje lokalny oryginał. Automatyczne
przenoszenie między właścicielami jest wyłączone. Jeśli na urządzeniu
znajduje się znacznik właściciela ze starej wersji, użyj pliku kopii.

Jeśli stare konto ma słowniki na serwerze, pierwsze uruchomienie proponuje
ich przeniesienie. Dotychczasowe tabele są tylko do odczytu. Zalogowany
właściciel pobiera dane przez aplikację, sprawdza je w przeglądarce i zapisuje
zaszyfrowany dokument. Starsze liczniki pozostają bez sztucznie tworzonych
zdarzeń. Import ma limit 20 000 wierszy na tabelę i 3 MiB dokumentu.
Przy przekroczeniu limitu lub błędzie walidacji zachowaj źródło do ręcznego
przeniesienia. Po potwierdzeniu kompletności i przygotowaniu kopii zaplanuj
osobne wycofanie starych jawnych danych oraz kopii serwerowych. Ta migracja
ich nie usuwa ani nie szyfruje w miejscu. Do tego czasu mają inny poziom ochrony.

## Zapis i konflikty

- Jedna wersja kolekcji na konto ma najwyżej 3 MiB przed szyfrowaniem.
  Po kodowaniu Base64 żądanie zajmuje około 4 MiB. Zapewnij obsługę takiego
  rozmiaru przez hosting. Serwer widzi rozmiar, właściciela, rewizję i czas.
- Przeglądarka trzyma ostatnią zatwierdzoną wersję w postaci zaszyfrowanej.
  Po zmianie czeka około 1,6 sekundy. Sprawdza też połączenie po powrocie
  sieci, zmianie widoczności i co minutę w widocznej karcie. Pobiera pełny
  dokument, gdy zmieniła się rewizja. Wysyła cały zmieniony dokument.
- `margines_write` porównuje oczekiwaną rewizję w tym samym poleceniu SQL,
  które zapisuje dane. Spóźniony zapis zwraca konflikt. Klient odrzuca
  cofnięcie rewizji względem lokalnego punktu odniesienia. Nowe urządzenie
  nie ma niezależnego dowodu, która rewizja jest najnowsza.
- Scalanie porównuje bazę, lokalne zmiany i stan serwera. Zachowuje osobne
  odpowiedzi oraz niezależne edycje. W razie kolizji edycji, usunięcia
  zmienionego wpisu lub naruszenia relacji użytkownik decyduje o całej
  kolekcji w ustawieniach. Najpierw pobierz osobną kopię. Przy wyborze
  wersji sprawdzamy ponownie, czy w międzyczasie dane się nie zmieniły.
- Web Locks dopuszcza jedną odblokowaną kartę danego konta w tym samym
  profilu. Po zablokowaniu lub wylogowaniu aplikacja usuwa robocze rekordy
  z tabel i zachowuje zaszyfrowany stan, również z oczekującymi zmianami.
  Po 15 minutach w tle aplikacja próbuje się zablokować. System może wstrzymać
  kartę. Szyfrowanie poszczególnych rekordów następuje przed zapisem,
  niezależnie od przycisku blokady. Nie da się w ten sposób zachować wpisów,
  których użytkownik nie zapisał albo których transakcja jeszcze nie zakończyła.
  Program nie gwarantuje usunięcia historycznych śladów wcześniejszych wersji
  z dysku. Baza gościa jest jawna. Używaj blokady systemowej i szyfrowania dysku.

## Odzyskiwanie bez frazy

Wybierz **Utwórz klucz odzyskiwania** przy zakładaniu konta lub przy
odblokowaniu starszego konta online. Podaj prawidłową frazę i zapisz
wygenerowany klucz, zanim zatwierdzisz formularz. Poczekaj na udaną
synchronizację. Drugie urządzenie ze starą kopią wymaga połączenia, aby
pobrać pierwszą wersję z obsługą odzyskiwania. Następne odblokowania
z tego urządzenia mogą działać bez sieci.

Przy eksporcie kopii możesz wygenerować niezależny klucz tylko dla tego
pliku. Starszą kopię v1 odtwórz przy użyciu znanej frazy, a następnie
wyeksportuj ponownie z kluczem. W razie utraty frazy wybierz **Użyj klucza
odzyskiwania**. Klucz umożliwia odczyt danych. Zachowaj go osobno w bezpiecznym
miejscu. Do zalogowania na nowym urządzeniu nadal potrzebny jest e-mail.
Jeżeli nie było wcześniej aktywnego klucza albo utracono obie metody dostępu,
sam kod e-mail nie wystarczy do odzyskania treści.

## Format kryptograficzny v1 i v2

Hasło jest normalizowane do NFC i kodowane w UTF-8. Zalecana jest fraza
z generatora aplikacji (32 losowe bajty) albo menedżera haseł. Krótka lub
przewidywalna fraza osłabia ochronę przed zgadywaniem offline.

- [Argon2id według drugiego profilu RFC 9106](https://www.rfc-editor.org/rfc/rfc9106.html#section-4)
  używa 64 MiB, 3 przebiegów, 4 ścieżek i soli 16 B. Wynik 32 B trafia
  do Web Crypto jako nieeksportowalny klucz. Worker kończy pracę po wyprowadzeniu klucza.
- [AES-256-GCM](https://csrc.nist.gov/pubs/sp/800/38/d/final) korzysta z nowego
  losowego IV 12 B dla każdego zapisu oraz znacznika 16 B. Każdy plik
  ma osobną sól. Dla synchronizacji sól jest stała dla danego konta.
- Nagłówek podstawowy 36 B zawiera kolejno ASCII `MRGN`, cztery bajty wersji, przeznaczenia
  (1 plik, 2 chmura, 3 lokalne zmiany), profilu KDF i algorytmu, następnie sól
  i IV. W v2 kolejne 60 B zawiera osobny IV 12 B, zaszyfrowany klucz 32 B
  i znacznik 16 B. Klucz odzyskiwania ma 32 losowe bajty i zapis `MGR2-`
  z Base64URL bez dopełnienia. Szyfruje materiał klucza danych przez AES-256-GCM,
  wiążąc go z solą i właścicielem albo trybem pliku. Serwer otrzymuje wyłącznie
  zabezpieczoną postać klucza danych. Po nagłówku występują szyfrogram i
  znacznik całego dokumentu. Dane uwierzytelniane obejmują
  pełny nagłówek. Dla chmury i zmian lokalnych dopisujemy UTF-8 wyniku
  `JSON.stringify([owner, revision])`. Właściciel składa się z hosta projektu
  oraz UUID po ukośniku. Zmiana hosta projektu wymaga eksportu i ponownego
  zaimportowania z pliku. Zachowaj ten sam host podczas aktualizacji.
- Rekordy robocze korzystają z [XChaCha20-Poly1305](https://doc.libsodium.org/secret-key_cryptography/aead/chacha20-poly1305/xchacha20-poly1305_construction)
  z losowym nonce 24 B. Nazwa tabeli, właściciel oraz indeksy są
  uwierzytelniane. [HKDF-SHA-256](https://www.rfc-editor.org/rfc/rfc5869.html)
  wyprowadza odrębne klucze szyfrowania rekordów i HMAC-SHA-256 dla wyszukiwania
  haseł. Jawne pozostają identyfikatory, relacje, wybrane czasy, rozmiary,
  preferencje interfejsu i znaczniki synchronizacji. Ochrona nie obejmuje
  pamięci odblokowanej karty ani usunięcia lub cofnięcia całej bazy przez system.
- Zawartość plików i synchronizacji nie wymaga RSA ani wymiany klucza publicznego.
  Nie jest to gwarancja odporności całego systemu na komputery kwantowe.
  TLS, podpisy tokenów, dostarczenie kodu aplikacji i poczty zależą od platformy.
  Monitoruj [zalecenia NIST](https://www.nist.gov/pqc/nist-statement-implications-recent-research-cryptographic-security).
  Złośliwy kod na urządzeniu lub zmodyfikowany frontend może odczytać dane
  podczas korzystania. Tłumacz i usługi wymowy nadal otrzymują wybrane teksty.

## Weryfikacja przed wdrożeniem

`npm test` uruchamia m.in. migracje w tymczasowej instancji PostgreSQL
(PGlite) z testowymi rolami Auth, sprawdza zasady dostępu, odtwarzanie
po błędzie, konflikty i wektor testowy z niezależnej implementacji szyfrowania.
`npm run build` i `npm run test:e2e` testują dwie przeglądarki z lokalnym
symulatorem odpowiedzi Supabase. Nie podłączają prawdziwej poczty.

Przed wdrożeniem sprawdź też na dedykowanym projekcie testowym rejestrację,
ponowne logowanie, odbiór wiadomości, odświeżanie sesji, rozdzielenie dwóch
kont, zmianę danych offline oraz odtworzenie pliku na docelowych telefonach.
Przy wycofaniu funkcji odłącz konfigurację kont. Zachowaj bazę i kopie.
Starszy klient nie odczyta nowych szyfrogramów.
