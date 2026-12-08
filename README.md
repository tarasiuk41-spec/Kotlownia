# 🔥 Kotłownia – Asystent Spalania Ekogroszku

Lekka aplikacja webowa (SPA / PWA) działająca lokalnie w przeglądarce, stworzona do kontroli zapasu opału, analizy dobowego zużycia ekogroszku oraz korelacji spalania z temperaturą zewnętrzną.

## ✨ Główne funkcje

- **Magazyn i Finanse (Worki / kg / PLN):** Bieżący podgląd stanu opału w workach, kilogramach oraz przeliczeniu na złotówki.
- **Szybki Zasyp:** Rejestracja załadunku jednym kliknięciem (`+1`, `+2`, `+3`, `+4` worki) lub wpisanie dowolnej wartości.
- **Model obliczeń „zasyp zasila okres do kolejnego zasypu”:** Ilość wsypanego opału dzielona jest przez dokładny czas do kolejnego załadunku, co precyzyjnie oddaje spalanie przy zasypywaniu zasobnika do pełna.
- **Prognoza zapasów:** Wyliczanie szacowanej liczby dni oraz dokładnej daty wyczerpania opału na podstawie średniego spalania.
- **Pogoda na żywo i wykresy:** Automatyczne pobieranie temperatury z darmowego API **Open-Meteo** i zestawianie jej ze zużyciem opału na wykresach (Chart.js).
- **Dziennik nastaw sterownika:** Baza sprawdzonych parametrów podawania, nadmuchu i temperatury kotła.
- **Pełny Eksport / Import Excel (`.xlsx`):** Kopia zapasowa i analiza danych w arkuszu kalkulacyjnym dzięki bibliotece SheetJS.

## 🚀 Uruchomienie na GitHub Pages

1. Wrzuć wszystkie pliki z archiwum do swojego repozytorium na GitHubie (`main`).
2. Wejdź w **Settings → Pages** i jako źródło wybierz gałąź `main` oraz folder `/ (root)`.
3. Po chwili aplikacja będzie dostępna pod adresem `https://TWOJ_LOGIN.github.io/NAZWA_REPOZYTORIUM/`.

## Pomiary z Mojego gniazdka

1. W zalogowanym Moim gniazdku otwórz **Pompa → Historia**, wybierz datę i pobierz **CSV do Kotłowni**. Eksport zwraca tylko dostępne pomiary; przestawienie daty nie odpytuje ponownie Tuya.
2. W Kotłowni otwórz **Pulpit i Zasyp → Dzisiaj → Importuj CSV**. Wczytanie tego samego pliku nie dubluje pomiarów. Wczytanie pliku z większym pokryciem aktualizuje wcześniejszy szacunek. Nie zmienia to magazynu, zasypów ani ustawień urządzeń.
3. Dla porównania wczytaj pliki z dwóch dni. W **Nastawy Sterownika → Porównanie nastaw A/B** podaj oba dni, godzinę zmiany (czas polski) i jej opis. Porównanie używa pełnych cykli grzania WT-20, temperatury za zaworem 4D i temperatury zewnętrznej blisko startu. Jeśli brakuje porównywalnych cykli, zostaną oznaczone jako brak danych.
4. Spalanie to szacunek z zarejestrowanego czasu podajnika i kalibracji 0,24 kg/min. Nie dolicza luk; czas zgłoszonego grzania WT-20 nie jest pomiarem poboru pompy. Prognoza zasobnika pozostaje osobnym szacunkiem z historii zasypów.

Pomiary CSV, zapisane próby A/B i notatki o popiele pozostają w pamięci tej przeglądarki. Zachowaj źródłowe CSV, bo plik XLSX nadal obejmuje dotychczasowe dane Kotłowni, z wyłączeniem pomiarów CSV i nowych notatek. Zdjęcie popiołu jest tylko podglądem lokalnym.

Testy logiki: `node --test tests/*.test.mjs`.

### Automatyczne pobieranie przy otwarciu

Na GitHub Pages otwórz **Dzisiaj → Pomiary z Gniazdka → Połącz z Gniazdkiem**. W oknie prywatnego Gniazdka zatwierdź dostęp do odczytów. W tej przeglądarce Kotłownia będzie potem samodzielnie pobierać ostatnie trzy dni. Dostęp jest tylko do wybranych zapisanych pomiarów, nie do sterowania, hasła panelu ani kluczy Tuya. Uprawnienie można odwołać przyciskiem **Rozłącz** lub w Gniazdku przez **Zarządzaj dostępem**; wygasa po 180 dniach. Stare pomiary można nadal wczytać ręcznie z CSV.

Nowa funkcja wymaga wdrożenia zgodnej wersji Mojego gniazdka na Cloudflare. Stare odczyty lokalne pozostają dostępne przy przerwie.
